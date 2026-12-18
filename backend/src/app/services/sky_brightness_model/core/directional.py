"""Frozen SQM-L inference for Android. No training data or network access."""
from math import asin, atan2, cos, degrees, exp, hypot, isfinite, log10, radians, sin

from .config import EnvironmentConfig
from .data_loader import get_interp_indices, pressure_to_cloud_base_height_km

# Coarse applicability centre and model parameters, without observation locations.
CENTER = (33.427, 126.531)
RADIUS_M = 200.
PIVOT = 17.20398745104102
LOCAL = (
    (0.09194191350476699, (17.139979661491534, 0.12063717328806395, 0.931192899234458, 0.4847509554314433)),
    (0.09317206841862098, (17.141164965358236, 0.1148466620890265, 0.902189117175603, 0.4698986665038757)),
    (0.09454550983435261, (17.144249745341806, 0.10055436088153258, 0.8284817979953253, 0.43208931460531824)),
    (0.11918215815373506, (17.143378249842705, 0.11584470734946556, 0.9522485392291228, 0.4940920199702491, -0.44033499486262906, -0.4312011136531393)),
    (0.12104917970937795, (17.144286992742092, 0.11053485354387149, 0.9209324279721944, 0.4781559681391569, -0.40262225876690494, -0.39346784634570653)),
    (0.11786620860870926, (17.14679056044336, 0.09724441565877806, 0.8424450334953248, 0.4381364338863029, -0.3227651774277509, -0.31380741010790614)),
    (0.12477540300318438, (17.146350211072082, 0.1142021641075796, 0.9499595685909892, 0.49405710433852, -0.45034134733762793, -0.4523539906593994, 0.022071071951853344, 0.2851085617293624)),
    (0.12338209077775919, (17.14678480552326, 0.10920500348764978, 0.9190520139867309, 0.47805480797530797, -0.4103260312235427, -0.4099962689561679, 0.016802891665565672, 0.24163670357077327)),
    (0.11408546798949354, (17.148489507886914, 0.09642400975952925, 0.8412491015096184, 0.43796883185926844, -0.326975925959699, -0.32317784142224626, 0.008527522593615944, 0.16733507745260712)),
)
TRANSPORT = (
    (0.10244331764384329, (17.4062605773057, 0.06326524750441387, 1.5766693087337922, 0.4463962826738316, 0.6693861663614072)),
    (0.09882785796105965, (17.311326919104797, 0.07820815178270446, 1.300246294650106, 0.44642688973043154, 0.4260333946995428)),
    (0.08895789076068193, (17.201378156986245, 0.08837075772291292, 0.9498431768271213, 0.4250783142483927, 0.141452956816647)),
    (0.12571532534646118, (17.381377959403835, 0.06653620788770553, 1.5213531272577452, 0.46745606633790093, -0.3033995395675716, -0.4514645017400447, 0.5971692581888629)),
    (0.12186849124086167, (17.290148334740636, 0.08022382887247909, 1.2578093739533929, 0.46227493804927466, -0.3243378744787445, -0.40489047676452694, 0.3645468367711921)),
    (0.10713142501273523, (17.189067127454262, 0.08847686061926935, 0.9312379128004092, 0.4338980038442897, -0.30367790072068357, -0.31648868485823045, 0.10449023098743632)),
    (0.12855000294738808, (17.380042676603598, 0.06632610351593987, 1.5105936433968392, 0.4671544229572609, -0.3103959459090111, -0.4708060798445462, -0.04041475023611042, 0.24789198365998044, 0.5876756089306696)),
    (0.12292959977890504, (17.28944301710722, 0.07982350532105831, 1.2494387319466835, 0.46214687425317935, -0.33117592889561476, -0.42050274945529587, -0.015120712622393784, 0.22254152971492924, 0.35720851065243586)),
    (0.10357608930806388, (17.189365341398776, 0.08799193370367647, 0.9272542095368397, 0.43380287495636355, -0.3081183146454019, -0.32567204971470004, 0.002446044620085658, 0.1636711888395902, 0.10114974368636459)),
)
ART_SCALE = 0.3548913200550485
TWILIGHT_GAIN = 1.481668301347112
TWILIGHT_EXP = 1.3230622918214614


def solar_position(instant, latitude, longitude):
    """Approximate airless Sun position from UTC, east-positive longitude."""
    days = instant.timestamp()/86400. - 10957.5
    anomaly = radians((357.529 + .98560028*days) % 360.)
    ecliptic = radians((280.459 + .98564736*days + 1.915*sin(anomaly)
                        + .020*sin(2*anomaly)) % 360.)
    eps = radians(23.439 - .00000036*days)
    ra = atan2(cos(eps)*sin(ecliptic), cos(ecliptic))
    dec = asin(sin(eps)*sin(ecliptic))
    ha = radians((280.46061837 + 360.98564736629*days + longitude) % 360.) - ra
    lat = radians(latitude)
    up = sin(lat)*sin(dec) + cos(lat)*cos(dec)*cos(ha)
    north = cos(lat)*sin(dec) - sin(lat)*cos(dec)*cos(ha)
    east = -cos(dec)*sin(ha)
    return degrees(asin(max(-1., min(1., up)))), degrees(atan2(east,north)) % 360.


def applicable(latitude, longitude, altitude, azimuth, instant, aod, fraction):
    if (altitude is None or azimuth is None or fraction is None or aod is None or
            not 30 <= altitude <= 90 or not 0 <= azimuth <= 360 or
            not .5 <= fraction <= .85 or not 0 <= aod <= 5):
        return None
    distance = 111200*hypot(latitude-CENTER[0],(longitude-CENTER[1])*cos(radians(CENTER[0])))
    if distance > RADIUS_M:
        return None
    sun = solar_position(instant, latitude, longitude)
    return sun if sun[0] <= -18 or -11 <= sun[0] <= -9 else None


def cloud_height(block, target):
    """Do not turn a missing pressure endpoint into a real layer by interpolation."""
    try:
        i, j, w = get_interp_indices(block, target)
        arr = block['convectivecloudbase_pressure']
        a, b = float(arr[i]), float(arr[j])
        if all(isfinite(p) and 0 < p <= 1100 for p in (a,b)):
            km = pressure_to_cloud_base_height_km((1-w)*a + w*b, 1.)
            if .1 <= km < 29:
                return km, False
    except (TypeError, ValueError, KeyError, IndexError, OverflowError):
        pass
    return 2., True


def luminance(mag):
    return 10**((12.59-mag)/2.5)


def magnitude(value):
    if not isfinite(value) or value <= 0:
        raise ValueError('Invalid luminance')
    return 12.59-2.5*log10(value)


def sunlight(sun, zenith, azimuth, *, regional=True):
    """Return the beam-integrated solar excess for the two fitted exponents."""
    alt, az = sun
    if alt <= -18:
        return 0., 0.
    if not (-11 <= alt <= -9 if regional else -15 <= alt <= -5):
        raise ValueError('Outside twilight window')
    from .modern_sky import look_vector, sensor_rays
    direction = look_vector(90-alt, az)
    x = -alt-5.
    zen = max(0.,luminance(11.84+1.518*x-.057*x*x)-luminance(22.))
    local = reference = 0.
    for z, a, weight in sensor_rays(zenith,azimuth,20.):
        if z >= 90:
            continue
        value = zen*weight/max(cos(radians(z)),sin(radians(1.)))
        delta = float(look_vector(z,a)@direction)-sin(radians(alt))
        local += value*exp(delta)
        reference += value*TWILIGHT_GAIN*exp(TWILIGHT_EXP*delta)
    return local, reference


def estimate(altitude, azimuth, solar, cloudy_mag=None, reference=None):
    h, a = radians(altitude), radians(azimuth)
    r = 0. if altitude == 90 else cos(h)
    basis = [1., 3*(sin(h)-.75)]
    for k in range(1,4):
        radius = r/k**.75
        basis.extend((radius*cos(k*a), radius*sin(k*a)))

    def blend(members, physical):
        result = 0.
        for weight, coef in members:
            m = sum(v*c for v,c in zip(basis,coef[:-1] if physical else coef))
            if physical:
                m += coef[-1]*(cloudy_mag-17.)
            if solar:
                middle = (PIVOT + m)/2
                m += magnitude(luminance(middle)+solar)-middle
            result += weight*m
        return result

    local = blend(LOCAL, False)
    if cloudy_mag is None:
        return local
    background = luminance(PIVOT)
    pred = local+(blend(TRANSPORT, True)-local)*background/(background+solar)
    if altitude > 60:
        x = (90-altitude)/30.
        w = x*x*(3-2*x)
        return w*pred+(1-w)*reference
    return pred


def predict(env, coordinates, angles, moon, pixels, dem):
    """Only solve the clear column when the zenith blend needs it."""
    from .calculator import calculate_directional_shielding
    from .modern_sky import run_modern_pipeline
    zen, az = angles
    sun, base, assumed = env['directional']
    beam, ref_sun = sunlight(sun,zen,az)
    shield = calculate_directional_shielding(coordinates,moon[1],*dem,max_dist_km=30.)
    config = EnvironmentConfig(aod=env['aod'], cloud_base_h=base, cloud_fraction=1.,
                               moon_phase_angle_deg=env['moonPhaseAngle'], omega_a=.95, g=.75)
    config.cloud_optical_depth = 10.
    config.cloud_base_source = 'assumed_2km' if assumed else 'pressure_proxy'
    config.cloud_thickness_km = 1.
    config.cloud_single_scattering_albedo = .999
    config.cloud_asymmetry = .85
    config.transport_ground_albedo = .15
    config.transport_n_mu, config.transport_n_phi = 6, 8
    config.transport_grid_refinement = 1
    config.transport_tolerance = .005
    config.transport_max_orders = 512
    config.instrument_fwhm_deg = 20.
    config.include_direct_moon = True

    def column(fraction):
        config.cloud_fraction = fraction
        p = run_modern_pipeline(pixels, angles, moon, config, shield, return_components=True)
        if not p['transport']['cloudy' if fraction else 'clear']['converged']:
            raise ValueError('Unresolved scattering')
        return (683*(p['I_art_final']+p['I_cloud_final']),
                683*(p['I_ml_final']+p['I_bg_final']))

    art, other = column(1.)
    reference = None
    if zen < 30:
        clear_art, clear_other = column(0.)
        c = env['cloudFraction']
        reference = ((1-c)*magnitude(ART_SCALE*clear_art+clear_other+ref_sun)
                     +c*magnitude(ART_SCALE*art+other+ref_sun))
    return estimate(90-zen,az,beam,magnitude(art+other),reference)

