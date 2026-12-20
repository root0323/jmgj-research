package io.github.root0323.astrosky;

import org.junit.Test;
import static org.junit.Assert.*;

public class HeadingFusionTest {
    private static final long DT = 20_000_000L;
    // Body axes, expressed in east/north/up, for a given camera aim and clockwise roll.
    static float[] pose(double az, double alt, double roll) {
        double a = Math.toRadians(az), b = Math.toRadians(alt), r = Math.toRadians(roll);
        double[] f = {Math.sin(a)*Math.cos(b), Math.cos(a)*Math.cos(b), Math.sin(b)};
        double[] right = {Math.cos(a), -Math.sin(a), 0};
        double[] top = {-Math.sin(a)*Math.sin(b), -Math.cos(a)*Math.sin(b), Math.cos(b)};
        float[] m = new float[9];
        for (int i=0; i<3; ++i) {
            m[3*i] = (float)(right[i]*Math.cos(r) - top[i]*Math.sin(r));
            m[3*i+1] = (float)(right[i]*Math.sin(r) + top[i]*Math.cos(r));
            m[3*i+2] = (float)-f[i];
        }
        return m;
    }

    private void angle(double expected, double actual) {
        assertEquals(0, Math.IEEEremainder(actual-expected, 360), 0.0001);
    }

    @Test public void screenTopAcrossFourDisplayRotationsAndDeclination() {
        for (int orientation=0; orientation<4; ++orientation)
            for (double az : new double[]{0, 90, 180, 270, 359.9})
                for (double alt : new double[]{-23, 0, 56, 89.99, 90}) {
                    // ROTATION_90 means the device has turned counterclockwise by 90 degrees.
                    float[] m = pose(az, alt, 17 - orientation*90);
                    double[] aim = SkyDirection.fromMatrix(m, -7.2);
                    angle(az-7.2, aim[0]);
                    assertEquals(alt, aim[1], .0001);
                    angle(17, SkyDirection.rollDegrees(m, orientation));
                }
    }
    @Test public void northWrapVerticalAimAndMagneticSpikeDoNotResetGyro() {
        HeadingFusion f = new HeadingFusion();
        for (int i=1; i<=100; ++i) {
            long t=i*DT;
            double a=350+i, b=i<=50 ? 40+i : 140-i;
            boolean ok=i<10 || i>75;
            f.relative(pose(a-135,b,20),t);
            f.north(pose(ok ? a : a+68,b,20),t,ok);
            assertTrue(f.ready(t));
            angle(135,f.correctionDegrees());
        }
        assertFalse(f.ready(150*DT));
        f.reset(); f.relative(pose(10,10,0),DT);
        assertFalse(f.ready(DT));
    }
    @Test public void staggeredSamplesAndSlowGyroDrift() {
        HeadingFusion f = new HeadingFusion();
        f.relative(pose(20,30,0),DT);
        for (int i=2;i<301;i++) {
            long t=i*DT;
            f.north(pose(20+2*(i-1.5)+63,30,0), t-DT/2, true);
            f.relative(pose(20+2*(i-1)+.005*i,30,0),t);
            assertTrue(f.ready(t));
            assertEquals(63-.005*i,f.correctionDegrees(),.15);
        }
    }
    @Test public void provisionalFixReplacedAndSingleBadReadingBounded() {
        HeadingFusion f=new HeadingFusion();
        for (int i=1;i<=3;i++) {
            f.north(pose(i==2 ? 42 : 131,35,45),i*DT,i>=2);
            f.relative(pose(12,35,45),i*DT);
            assertEquals(i==1 ? 119 : 30,f.correctionDegrees(),i==3 ? .29 : .0001);
        }
        f.relative(pose(110,30,0),100*DT);
        assertFalse(f.ready(100*DT));
    }
    @Test public void plausibleStrengthWithWrongInclination() {
        float[] m = pose(0,0,0);
        assertFalse(HeadingFusion.badDip(m,new float[]{0,-40,-30},53.13));
        assertTrue(HeadingFusion.badDip(m,new float[]{0,0,-50},53.13));
    }
    @Test public void rejectsShortFalseNorthButAcceptsPersistentRecalibration() {
        HeadingFusion f = new HeadingFusion();
        for (int i=1; i<=300; ++i) {
            double az = (i*2) % 360;
            double bias = (i>12 && i<43) || i>=65 ? 21 : 0;
            f.relative(pose(az,89.98,89),i*DT);
            f.north(pose(az+bias,89.98,89),i*DT,true);
            if (i<105) angle(0,f.correctionDegrees());
            if (i==18) assertTrue(f.suspect());
        }
        assertFalse(f.suspect());
        assertEquals(21,f.correctionDegrees(),.1);
    }
    @Test public void localFieldMagnitudeGuard() {
        assertFalse(HeadingFusion.disturbed(30,0,-40,49));
        assertTrue(HeadingFusion.disturbed(30,30,-80,49));
        assertTrue(HeadingFusion.disturbed(0,0,0,49));
    }
}
