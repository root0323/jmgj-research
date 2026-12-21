"""Bounded-memory directional calculation for the desktop and WASM clients.
The optional local SQM-L fit still uses its original geometry and coefficients.
"""
import math
import numpy as np
from dataclasses import replace
from .config import BLACK_MARBLE_RADIANCE_TO_SI
from .calculator import LightPollutionModel, calculate_target_coordinate, regional_sources

CHUNK = 128


def regional_config(config):
    """Garstang emission prior (G=0.15,F=0.10, doi:10.1002/ntls.10019).
    Match the existing directional branch aerosol asymmetry. These are
    regional defaults, not measurements of a particular town or direction.
    """
    return replace(config,Q=.15,q=.10,g=.75)


def zenith_config(config, site):
    """Independent absolute-light calibration, never used for angular contrast.

    Preserve the existing application prior outside the local fit. The local
    q=0.35 is an empirical effective coefficient selected on five zenith
    readings, not a measured fraction of light emitted by individual lamps.
    Taper the coefficient change over the adjacent ring to avoid a GPS seam.
    """
    from .directional import CENTER, RADIUS_M
    north = site[0]-CENTER[0]
    east = (site[1]-CENTER[1])*math.cos(math.radians(CENTER[0]))
    radius = 111200.*math.hypot(north,east)/RADIUS_M
    if radius >= 2.:
        return config
    t = max(0.,radius-1.)
    t = t*t*(3.-2.*t)
    return replace(config,Q=.15+t*(config.Q-.15),q=.35+t*(config.q-.35),
                   g=.75+t*(config.g-.75))


def add_angular_excess(zenith, reference, ray):
    """Combine in linear radiance. The template contributes zero at the pole.

    Where the template alone is stronger than the entire anchor, scale its
    anisotropic part down uniformly in every direction. This prevents negative
    artificial radiances in dark directions without clipping individual rays.
    """
    if reference <= 0.:
        return zenith+ray
    if reference > zenith:
        return zenith*(ray/reference)
    return (zenith-reference)+ray


def elevations(dem, lat, lon):
    """Sample heights at GLO-90 cell centres, including real zero-height water."""
    grid, affine = dem
    col, row = (~affine) * (lon, lat)
    u = np.clip(np.asarray(col)-.5, 0, grid.shape[1]-1)
    v = np.clip(np.asarray(row)-.5, 0, grid.shape[0]-1)
    i, j = u.astype(int), v.astype(int)
    ii, jj = np.minimum(i+1,grid.shape[1]-1), np.minimum(j+1,grid.shape[0]-1)
    x, y = u-i, v-j
    return ((1-y)*((1-x)*grid[j,i]+x*grid[j,ii]) + y*((1-x)*grid[jj,i]+x*grid[jj,ii])) * .001


def horizon(dem, start, end, lengths):
    """Maximum upward slope from each emitter toward the observing column.
    Sampling is bounded to one small block, with <=90 m spacing at 30 km.
    """
    n = max(10, int(math.ceil(float(np.max(lengths))/.09)))
    t = np.arange(1,n+1,dtype=float)[None,:]/n
    lat = start[:,0,None] + (end[:,0,None]-start[:,0,None])*t
    lon = start[:,1,None] + (end[:,1,None]-start[:,1,None])*t
    origin = elevations(dem, start[:,0], start[:,1])[:,None]
    dz = elevations(dem, lat, lon) - origin
    slope = np.max(dz / (np.maximum(lengths[:,None],.01)*t),axis=1)
    return np.where(lengths <= .1, 0., np.arctan(np.maximum(0., slope)))


def prepare(pixels, site, radius, budget, dem):
    chosen = regional_sources(pixels, site, radius, budget)
    if not chosen:
        return None
    coords = np.array([p["coord"] for p in chosen])
    lat, lon = np.radians(coords).T
    a, b = np.radians(site)
    east = np.cos(lat)*np.sin(lon-b)
    north = np.cos(a)*np.sin(lat) - np.sin(a)*np.cos(lat)*np.cos(lon-b)
    dot = np.sin(a)*np.sin(lat) + np.cos(a)*np.cos(lat)*np.cos(lon-b)
    distance = np.maximum(.01, 6371.*np.arctan2(np.hypot(east,north),dot))
    bearing = np.arctan2(east,north)
    shield = np.empty(len(chosen))
    for i in range(0,len(chosen),CHUNK):
        s = slice(i,i+CHUNK)
        shield[s] = horizon(dem, coords[s], np.broadcast_to(site,coords[s].shape), distance[s])
    return np.column_stack(([p["radiance"] for p in chosen],distance,bearing,shield))


# The distance to the source is R^2=(s-u)^2+b^2 along the sightline s.
# Substituting alpha=atan((s-u)/b) gives ds/R^2=dalpha/b exactly. This avoids
# assigning a wide 0.61 km trapezoid to a horizon peak just metres across.
NODES, WEIGHTS = np.polynomial.legendre.leggauss(48)


def finite_sources(sources, area):
    """Resolve the finite footprint of nearby pixels, conserving their light."""
    near = sources[:,1] < 3.*math.sqrt(area)
    if not near.any():
        return sources
    # Integrate the closest cells over a square of the model's original area.
    side = math.sqrt(area)
    offset = (np.arange(4)+.5)/4-.5
    de,dn = np.meshgrid(offset*side,offset*side)
    flux,r,a,h = sources[near].T
    east = (r*np.sin(a))[:,None]+de.ravel()
    north = (r*np.cos(a))[:,None]+dn.ravel()
    sub = np.column_stack((np.repeat(flux/16.,16),np.maximum(.01,np.hypot(east,north)).ravel(),
                           np.arctan2(east,north).ravel(),np.repeat(h,16)))
    return np.vstack((sources[~near],sub))


def artificial(sources, z, az, top, cfg, cloudy):
    """Integrate path attenuation and scattering with bounded vector blocks."""
    cosine, sine = math.cos(z), math.sin(z)
    def air_mass(mu):
        mu = np.maximum(mu, math.cos(math.radians(89.9)))
        return 1./(mu+.025*np.exp(-11.*mu))
    sight_mass = air_mass(cosine)
    q = .554*cfg.q/max(2.*cfg.Q*(1.-cfg.q),1e-5)
    total = 0.
    for i in range(0,len(sources),CHUNK):
        strength, distance, bearing, shield = sources[i:i+CHUNK].T
        u = distance*sine*np.cos(az-bearing)
        b = np.sqrt(np.maximum(distance*distance-u*u,1e-16))
        lo = np.arctan2(.001/cosine-u,b)
        hi = np.arctan2(top/cosine-u,b)
        half = (hi-lo)*.5
        alpha = half[:,None]*NODES[None,:]+((hi+lo)*.5)[:,None]
        h = np.clip((u[:,None]+b[:,None]*np.tan(alpha))*cosine,.001,top)
        mu = np.clip(h*np.cos(alpha)/b[:,None],0.,1.)
        phase = -np.sin(alpha)
        molecular = np.exp(-h/cfg.scale_height)
        aerosol = np.exp(-cfg.gamma*h)
        depth = cfg.tau0_m*(1.-molecular)+cfg.aod*(1.-aerosol)
        rayleigh = .75*cfg.tau0_m/cfg.scale_height*molecular
        mie = cfg.omega_a*cfg.gamma*cfg.aod*aerosol*(1.-cfg.g**2)
        scatter = (rayleigh*(1.+phase**2)+mie/np.maximum(1.+cfg.g**2-2.*cfg.g*phase,1e-5)**1.5)/(4.*math.pi)
        cutoff = np.sin(shield)
        path = (mu+q*np.arccos(mu)**4)*np.exp(-depth*(air_mass(mu)+sight_mass))
        value = np.sum(WEIGHTS*path*scatter*(mu>=cutoff[:,None]),axis=1)*half/b
        if cloudy:
            mc = np.clip(top/np.hypot(top/cosine-u,b),0.,1.)
            tau = cfg.tau0_m*(1.-math.exp(-top/cfg.scale_height))+cfg.aod*(1.-math.exp(-cfg.gamma*top))
            reflection = cfg.rho_albedo/(math.pi*top*top)*(mc+q*np.arccos(mc)**4)*mc**4
            value += reflection*np.exp(-tau*(air_mass(mc)+sight_mass))*(mc>=cutoff)
        total += float(strength @ value)
    return total*cfg.pixel_area


def artificial_column(sources, z, az, height, cloudy, anchor, shape, cache):
    # The optional cache is owned by a single immutable source/terrain entry.
    # Only two sky columns are retained, independent of azimuth and lunar time.
    def optics(c):
        return (c.Q,c.q,c.g,c.aod,c.tau0_m,c.scale_height,c.gamma,c.omega_a,
                c.rho_albedo,c.pixel_area)
    key = (height,optics(anchor),optics(shape))
    saved = cache.get(cloudy) if cache is not None else None
    if saved is None or saved[0] != key:
        zenith = artificial(sources,0.,0.,height,anchor,cloudy)
        reference = None
    else:
        _,zenith,reference = saved
    if z != 0. and reference is None:
        reference = artificial(sources,0.,0.,height,shape,cloudy)
    if cache is not None:
        cache[cloudy] = (key,zenith,reference)
    if z == 0.:
        return zenith
    ray = artificial(sources,z,az,height,shape,cloudy)
    return add_angular_excess(zenith,reference,ray)


def evaluate(sources, site, angles, moon, cfg, dem, radius, env, column_cache=None):
    anchor = zenith_config(cfg,site)
    shape = regional_config(cfg)
    z, az = map(math.radians,angles)
    fraction = cfg.cloud_fraction if cfg.cloud_base_h < 30 else 0.
    height = cfg.cloud_base_h
    if fraction and not env.get("assumedCloudBase",False):
        # Pressure altitude is AMSL; scattering is integrated above the site.
        height -= float(elevations(dem,*site))
        if height < .1:
            env["cloudBaseAtSite"] = True
        height = min(30.,max(.1,height))
        env["cloudBaseAboveSiteKm"] = round(height,3)
    sources = finite_sources(sources,cfg.pixel_area)
    clear = artificial_column(sources,z,az,30.,False,anchor,shape,column_cache) if fraction < 1 else 0.
    overcast = artificial_column(sources,z,az,height,True,anchor,shape,column_cache) if fraction else 0.
    # Mix radiance, before logarithms. Cloud fraction is a coverage weight.
    artificial_si = ((1-fraction)*clear+fraction*overcast)*cfg.art_scale*BLACK_MARBLE_RADIANCE_TO_SI
    # Moon and natural background do not participate in the city-light fit.
    model = LightPollutionModel(replace(cfg,g=.75))
    moonlight = 0.
    if moon[0] < 90:
        end = calculate_target_coordinate(*site,moon[1],radius)
        obstruction = horizon(dem,np.array([site]),np.array([end]),np.array([radius]))[0]
        moonlight = model.calculate_moonlight(*np.radians(moon),z,az,math.degrees(obstruction))/683.
    return (artificial_si + moonlight + model.calculate_background())*cfg.k_multi_scatter
