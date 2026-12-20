package io.github.root0323.astrosky;

/**
 * Anchor the drift-prone game rotation to magnetic north. Compare the horizontal
 * rows, never two camera azimuths (undefined when looking straight up).
 * Input matrices map device axes to ENU. Time is monotonic sensor nanoseconds.
 */
final class HeadingFusion {
    private final float[] previous = new float[9], game = new float[9], absolute = new float[9];
    private long previousTime, gameTime, absoluteTime, usedTime, lastTrusted;
    private boolean anchored, trusted;
    private double offset, candidate;
    private long candidateStart;
    private boolean suspect;

    void reset() {
        previousTime = gameTime = absoluteTime = usedTime = lastTrusted = 0;
        anchored = trusted = false;
        offset = 0;
        candidateStart = 0;
        suspect = false;
    }

    void relative(float[] matrix, long time) {
        if (time <= gameTime) return;
        if (gameTime != 0 && time - gameTime > 300_000_000L) {
            previousTime = 0;
            anchored = false;
            lastTrusted = usedTime = candidateStart = 0;
            suspect = false;
        } else {
            previousTime = gameTime;
            System.arraycopy(game, 0, previous, 0, 9);
        }
        System.arraycopy(matrix, 0, game, 0, 9);
        gameTime = time;
        anchor();
    }

    void north(float[] matrix, long time, boolean reliable) {
        if (time <= absoluteTime) return;
        System.arraycopy(matrix, 0, absolute, 0, 9);
        absoluteTime = time;
        trusted = reliable;
        anchor();
    }

    private void anchor() {
        if (absoluteTime == 0 || absoluteTime <= usedTime || gameTime < absoluteTime) return;
        // Interpolate the relative sensor to the absolute sensor's timestamp.
        // Avoid mistaking the tablet's motion between two samples for yaw drift.
        if (absoluteTime < previousTime - 12_000_000L || gameTime - absoluteTime > 60_000_000L) return;
        double w = previousTime == 0 ? 1 : Math.max(0, (absoluteTime - previousTime) / (double)(gameTime - previousTime));
        double sin = 0, cos = 0;
        for (int i = 0; i < 3; ++i) {
            double east = previous[i] + w * (game[i] - previous[i]);
            double north = previous[i+3] + w * (game[i+3] - previous[i+3]);
            sin += absolute[i] * north - absolute[i+3] * east;
            cos += absolute[i] * east + absolute[i+3] * north;
        }
        if (!Double.isFinite(sin + cos) || Math.hypot(sin, cos) < 1.9) return;
        double measured = Math.atan2(sin, cos);
        long dt = absoluteTime - usedTime;
        usedTime = absoluteTime;
        // A magnetic jump can look accurate to the OS even while relative yaw
        // is stable. Wait for consistent time-aligned evidence before slewing.
        double innovation = Math.IEEEremainder(measured - offset, 2 * Math.PI);
        suspect = trusted && lastTrusted != 0 && Math.abs(innovation) > Math.toRadians(4);
        if (suspect) {
            if (candidateStart == 0 || dt > 150_000_000L ||
                    Math.abs(Math.IEEEremainder(measured - candidate, 2 * Math.PI)) > Math.toRadians(2.5)) {
                candidateStart = absoluteTime;
                candidate = measured;
            }
            if (absoluteTime - candidateStart < 800_000_000L) return;
        } else candidateStart = 0;
        // An initial low-quality fix is provisional. Never use relative yaw as north.
        if (!anchored || (trusted && lastTrusted == 0)) {
            offset = measured;
            anchored = true;
        } else if (trusted || lastTrusted == 0) {
            double error = innovation;
            double seconds = Math.min(0.06, dt * 1e-9);
            double gain = 1 - Math.exp(-seconds / (trusted ? 0.48 : 1.8));
            double limit = Math.toRadians(trusted ? 14 : 3) * seconds;
            offset += Math.max(-limit, Math.min(limit, gain * error));
        }
        if (trusted) lastTrusted = absoluteTime;
    }

    boolean ready(long time) {
        return anchored && Math.abs(time - gameTime) <= 90_000_000L && time - absoluteTime < 2_000_000_000L;
    }

    double correctionDegrees() { return Math.toDegrees(offset); }

    boolean suspect() { return suspect; }

    // Field magnitude alone cannot detect a local tilt of the magnetic field.
    // Android's device -> ENU matrix has up as its final row; field Z is down.
    static boolean badDip(float[] m, float[] field, double expectedDegrees) {
        double x = field[0], y = field[1], z = field[2];
        double length = Math.sqrt(x*x + y*y + z*z);
        if (!Double.isFinite(length) || length < 1) return true;
        double down = -(m[6]*x + m[7]*y + m[8]*z) / length;
        double dip = Math.toDegrees(Math.asin(Math.max(-1, Math.min(1, down))));
        return !Double.isFinite(dip) || Math.abs(dip - expectedDegrees) > 10;
    }

    static boolean disturbed(float x, float y, float z, double expectedMicroTesla) {
        double strength = Math.sqrt(x*x + y*y + z*z);
        return !Double.isFinite(strength) || Math.abs(strength - expectedMicroTesla) > Math.max(9, expectedMicroTesla * 0.20);
    }
}
