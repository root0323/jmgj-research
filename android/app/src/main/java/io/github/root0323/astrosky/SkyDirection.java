package io.github.root0323.astrosky;

/** Back camera (-device Z) in Android's east/north/up rotation matrix. */
public final class SkyDirection {
    public static double[] fromMatrix(float[] matrix, double declination) {
        double east = -matrix[2], north = -matrix[5], up = -matrix[8];
        double altitude = Math.toDegrees(Math.atan2(up, Math.hypot(east, north)));
        double azimuth = (Math.toDegrees(Math.atan2(east, north)) + declination + 720) % 360;
        return new double[] { azimuth, altitude };
    }
    /** Clockwise tilt of the visible screen top, independent of the tablet's natural orientation. */
    static double rollDegrees(float[] m, int displayRotation) {
        // Surface.ROTATION_0/90/180/270 put +Y, +X, -Y, -X at screen top.
        int axis = 1 - (displayRotation & 1);
        int sign = (displayRotation & 2) == 0 ? 1 : -1;
        double e = -m[2], n = -m[5], u = -m[8];
        double a = Math.atan2(e, n);
        double east = sign * m[axis], north = sign * m[3+axis], up = sign * m[6+axis];
        double right = east * Math.cos(a) - north * Math.sin(a);
        double vertical = up * Math.hypot(e, n) - u * (east * Math.sin(a) + north * Math.cos(a));
        return Math.toDegrees(Math.atan2(right, vertical));
    }
    private SkyDirection() { }
}
