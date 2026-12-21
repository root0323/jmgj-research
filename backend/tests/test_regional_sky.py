"""Synthetic geometry only. No observing logs or online data needed."""
import unittest
from unittest.mock import patch
from dataclasses import replace
import numpy as np
from affine import Affine
from app.api.endpoints.difficulty import weather_input, get_observer_angles
from app.services.sky_brightness_model.core import regional as reg
from app.services.sky_brightness_model.core.config import EnvironmentConfig


class RegionalSkyTests(unittest.TestCase):
    def setUp(self):
        self.site = (35., 128.)
        self.grid = np.zeros((301,301))
        self.dem = self.grid, Affine(.001,0,127.8495,0,-.001,35.1505)
        self.cfg = EnvironmentConfig(aod=.3,cloud_fraction=0.,cloud_base_h=2.)
        self.pixels = [{"coord":(35.+dy,128.), "radiance":20.} for dy in (.08,-.08)]
        self.src = reg.prepare(self.pixels,self.site,12.,1000,self.dem)

    def value(self, alt, az, sources=None, cfg=None, env=None):
        return reg.evaluate(self.src if sources is None else sources,self.site,
                            get_observer_angles(alt,az),(108.,123.),cfg or self.cfg,
                            self.dem,12.,{} if env is None else env)

    def test_coast_ridge_and_reversed_ridge(self):
        self.assertEqual(len(self.src),2)
        self.assertEqual(self.src[:,3].sum(),0.)
        north,south = self.value(12,0),self.value(12,180)
        self.assertAlmostEqual(north/south,1.,places=8)
        self.grid[185:195,:]=1700.
        ridge=reg.prepare(self.pixels,self.site,12.,1000,self.dem)
        self.assertGreater(ridge[1,3],.30)
        self.assertEqual(ridge[0,3],0.)
        self.assertLess(self.value(12,180,ridge),south)
        self.assertGreater(self.value(12,0,ridge),self.value(12,180,ridge))
        self.grid[:]=self.grid[::-1].copy()
        mirror=reg.prepare(self.pixels,self.site,12.,1000,self.dem)
        self.assertAlmostEqual(self.value(12,0,mirror)/self.value(12,180,ridge),1.,places=7)

    def test_cloud_cover_in_linear_units_and_pressure_reference(self):
        self.grid[:]=600.
        env={}
        cloudy=self.value(65,20,cfg=replace(self.cfg,cloud_fraction=1.),env=env)
        half=self.value(65,20,cfg=replace(self.cfg,cloud_fraction=.5))
        self.assertEqual(env["cloudBaseAboveSiteKm"],1.4)
        clear=self.value(65,20)
        self.assertNotEqual(cloudy,clear)
        self.assertAlmostEqual(2*half/(clear+cloudy),1.,places=11)
        self.assertNotEqual(clear,self.value(65,20,cfg=replace(self.cfg,aod=.05)))
        self.value(65,20,cfg=replace(self.cfg,cloud_fraction=.5,cloud_base_h=.4),env=env)
        self.assertTrue(env["cloudBaseAtSite"])
        self.assertEqual(env["cloudBaseAboveSiteKm"],.1)

    def test_pole_and_nearby_cells(self):
        s=np.array([[5.,.02,0.,0.],[12.,6.,1.,0.]])
        resolved=reg.finite_sources(s,self.cfg.pixel_area)
        self.assertEqual(len(resolved),17)
        self.assertEqual(resolved[:,0].sum(),17.)
        self.assertEqual(self.value(90,0,s),self.value(90,300,s))
        self.assertAlmostEqual(self.value(89.999,210,s)/self.value(90,0,s),1.,places=3)
        self.assertTrue(np.isfinite(self.value(.01,0,s)))

    def test_zenith_does_not_depend_on_angular_emission(self):
        baseline = self.value(90,0)
        north = self.value(15,0)
        with patch.object(reg,"regional_config",lambda c: replace(c,Q=.28,q=.02,g=.6)):
            self.assertEqual(baseline,self.value(90,240))
            self.assertNotEqual(north,self.value(15,0))

    def test_angular_excess_and_dark_directions(self):
        for level in (3.,5.,11.):
            self.assertEqual(reg.add_angular_excess(level,2.,2.),level)
            self.assertEqual(reg.add_angular_excess(level,2.,6.)-level,4.)
        self.assertEqual(reg.add_angular_excess(1.,3.,0.),0.)
        self.assertEqual(reg.add_angular_excess(1.,3.,3.),1.)
        self.assertEqual(reg.add_angular_excess(2.,0.,4.),6.)
        self.assertEqual(reg.add_angular_excess(0.,0.,0.),0.)

    def test_local_zenith_calibration_tapers_to_original_prior(self):
        from app.services.sky_brightness_model.core.directional import CENTER,RADIUS_M
        def config(r):
            return reg.zenith_config(self.cfg,(CENTER[0]+r*RADIUS_M/111200.,CENTER[1]))
        self.assertAlmostEqual(config(0).q,.35)
        self.assertAlmostEqual(config(1.5).q,(.35+self.cfg.q)/2.)
        for boundary in (1.,2.):
            self.assertAlmostEqual(config(boundary-1e-6).q,config(boundary+1e-6).q,places=8)
        self.assertIs(reg.zenith_config(self.cfg,self.site),self.cfg)

    def test_column_cache_is_bounded_and_reacts_to_weather(self):
        cache={}
        def calc(cfg,z,az,store):
            return reg.evaluate(self.src,self.site,(z,az),(108.,123.),cfg,self.dem,12.,{},store)
        base=replace(self.cfg,cloud_fraction=.5)
        with patch.object(reg,"artificial",wraps=reg.artificial) as run:
            calc(base,0.,0.,cache)
            self.assertEqual(run.call_count,2)
            calc(base,20.,180.,cache)
            self.assertEqual(run.call_count,6)
            calc(base,40.,30.,cache)
            self.assertEqual(run.call_count,8)
        for cfg in [replace(base,aod=.09),replace(base,cloud_base_h=.9),
                    replace(base,cloud_fraction=.8),base]:
            for z in (0.,.001,45.,89.):
                self.assertEqual(calc(cfg,z,340.,cache),calc(cfg,z,340.,None))
            self.assertEqual(len(cache),2)

    def test_validate_ensemble_before_interpolation(self):
        data={"time":["2026-01-20 18:00","2026-01-20 21:00"],"cloud":[[20,40],[-1,60],[0,0]]}
        self.assertEqual(weather_input(data,"cloud","2026-01-20 19:30",100),15.)
        data["cloud"]=[-1,1.4]
        self.assertIsNone(weather_input(data,"cloud","2026-01-20 19:30",5))
