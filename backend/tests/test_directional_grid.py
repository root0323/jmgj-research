"""Synthetic light fields only. No observations or API traffic."""
import math
import unittest
from unittest.mock import patch
from app.services.sky_brightness_model.core.calculator import regional_sources
from app.api.endpoints import difficulty as route


class DirectionalGridTest(unittest.TestCase):
    def test_regional_flux(self):
        for lat, lon in [(37.56,126.98), (35.18,129.07), (33.43,126.53), (37.48,130.90)]:
            with self.subTest(lat=lat,lon=lon):
                check_flux(lat,lon)

    def test_desktop_and_mobile(self):
        check_desktop()



def check_flux(lat, lon):
    # Bright distant cluster, nearby faint light, diffuse opposite sector,
    # and bright out-of-radius corners in the rectangular raster window.
    city = [dict(coord=(lat+i/100000,lon+.18),radiance=9.) for i in range(1900)]
    weak = [dict(coord=(lat+i/100000,lon-.15),radiance=.4) for i in range(1500)]
    near = dict(coord=(lat+.001,lon),radiance=.2)
    outside = dict(coord=(lat+.26,lon+.26),radiance=10000.)
    all_pixels = city + weak + [near,outside]
    reduced = regional_sources(all_pixels, (lat,lon), 30, 1000)
    assert len(reduced) <= 1000 and near in reduced and outside not in reduced
    assert math.isclose(math.fsum(p["radiance"] for p in reduced),17700.2)
    assert math.isclose(sum(p["radiance"] for p in reduced if p["coord"][1] < lon),600.)
    assert weak[0]["radiance"] == .4
    assert regional_sources([near,outside],(lat,lon),30,1000) == [near]


def check_desktop():
    def calculate(lat, lon, env, alt, az):
        assert az == 0 and alt == 90
        return dict(source="black-marble-dem", sqm=19.5)
    loc = dict(latitude=37.5,longitude=127.)
    when = "2026-12-18T13:00:00Z"
    args = dict(location=loc,datetime=when,altitude=90,azimuth=201,responses={},
                astronomy=dict(source="stellarium",datetime=when,location=loc,
                               altitude=-20,azimuth=80,phaseAngle=80))
    with patch.object(route, "fetch_black_marble_dem_sqm", calculate):
        desktop = route.evaluate_directional(route.DirectionalRequest(**args))
        assert desktop == route.evaluate_mobile_sky(route.CachedWeatherRequest(**args))
    assert desktop["sqm"] == 19.5 and desktop["environment"]["assumedClear"]
