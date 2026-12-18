// Immediate estimate from the frozen terrain-free branch while WASM builds the sky field.
// Keep the same solar window, photometry and SQM-L quadrature as directional.py.
const LOCAL_WEIGHTS: [number, number[]][] = [
  [
    0.09194191350476699,
    [
      17.139979661491534,
      0.12063717328806395,
      0.931192899234458,
      0.4847509554314433
    ]
  ],
  [
    0.09317206841862098,
    [
      17.141164965358236,
      0.1148466620890265,
      0.902189117175603,
      0.4698986665038757
    ]
  ],
  [
    0.09454550983435261,
    [
      17.144249745341806,
      0.10055436088153258,
      0.8284817979953253,
      0.43208931460531824
    ]
  ],
  [
    0.11918215815373506,
    [
      17.143378249842705,
      0.11584470734946556,
      0.9522485392291228,
      0.4940920199702491,
      -0.44033499486262906,
      -0.4312011136531393
    ]
  ],
  [
    0.12104917970937795,
    [
      17.144286992742092,
      0.11053485354387149,
      0.9209324279721944,
      0.4781559681391569,
      -0.40262225876690494,
      -0.39346784634570653
    ]
  ],
  [
    0.11786620860870926,
    [
      17.14679056044336,
      0.09724441565877806,
      0.8424450334953248,
      0.4381364338863029,
      -0.3227651774277509,
      -0.31380741010790614
    ]
  ],
  [
    0.12477540300318438,
    [
      17.146350211072082,
      0.1142021641075796,
      0.9499595685909892,
      0.49405710433852,
      -0.45034134733762793,
      -0.4523539906593994,
      0.022071071951853344,
      0.2851085617293624
    ]
  ],
  [
    0.12338209077775919,
    [
      17.14678480552326,
      0.10920500348764978,
      0.9190520139867309,
      0.47805480797530797,
      -0.4103260312235427,
      -0.4099962689561679,
      0.016802891665565672,
      0.24163670357077327
    ]
  ],
  [
    0.11408546798949354,
    [
      17.148489507886914,
      0.09642400975952925,
      0.8412491015096184,
      0.43796883185926844,
      -0.326975925959699,
      -0.32317784142224626,
      0.008527522593615944,
      0.16733507745260712
    ]
  ]
];
const BEAM_RINGS: [number, number][] = [[0.11905882846203286, 0.07576880763668634], [0.2769855054905208, 0.04443226095927242], [0.4465096535811455, 0.0047356018017695204], [0.6425614521613758, 6.332960227173184e-05]];
const PIVOT = 17.20398745104102;
const RAD = Math.PI / 180;
function luminance(mag: number) { return 10 ** ((12.59 - mag) / 2.5); }

export function localSqmPreview(lat: number, lon: number, alt: number, az: number,
  instantMs: number, cloudPercent: number | null, aod: number | null): number | null {
  if (![lat, lon, alt, az, instantMs].every(Number.isFinite) || alt < 30 || alt > 90 ||
    az < 0 || az > 360 || cloudPercent == null || !(cloudPercent >= 50 && cloudPercent <= 85) ||
    aod == null || !(aod >= 0 && aod <= 5) ||
    111200 * Math.hypot(lat - 33.427, (lon - 126.531) * Math.cos(33.427 * RAD)) > 200) return null;

  const { sin, cos, atan2, asin } = Math;
  const d = instantMs / 86400000 - 10957.5;
  const g = (357.529 + .98560028*d)*RAD;
  const ecliptic = (280.459 + .98564736*d + 1.915*sin(g) + .020*sin(2*g))*RAD;
  const eps = (23.439 - .00000036*d)*RAD;
  const ra = atan2(cos(eps)*sin(ecliptic), cos(ecliptic));
  const dec = asin(sin(eps)*sin(ecliptic));
  const ha = (280.46061837 + 360.98564736629*d + lon)*RAD - ra;
  const up = sin(lat*RAD)*sin(dec) + cos(lat*RAD)*cos(dec)*cos(ha);
  const sunAlt = asin(Math.max(-1, Math.min(1, up))) / RAD;
  const h = alt*RAD, a = az*RAD;
  let excess = 0;
  if (sunAlt > -18) {
    if (sunAlt < -11 || sunAlt > -9) return null;
    const north = cos(lat*RAD)*sin(dec) - sin(lat*RAD)*cos(dec)*cos(ha);
    const east = -cos(dec)*sin(ha);
    const forward = sin(a)*east + cos(a)*north;
    const tangent = cos(a)*east - sin(a)*north;
    const x = -sunAlt - 5;
    const zen = luminance(11.84 + 1.518*x - .057*x*x) - luminance(22);
    for (const [theta, weight] of BEAM_RINGS) {
      for (let i = 0; i < 8; i++) {
        const phi = (i + .5)*Math.PI/4;
        const z = cos(theta)*sin(h) - sin(theta)*sin(phi)*cos(h);
        if (z <= 0) continue;
        const dot = z*up + (cos(theta)*cos(h) + sin(theta)*sin(phi)*sin(h))*forward
          + sin(theta)*cos(phi)*tangent;
        excess += zen*weight*Math.exp(dot-up)/Math.max(z,sin(RAD));
      }
    }
  }
  const basis = [1, 3*(sin(h)-.75)];
  for (let k=1; k<=3; k++) {
    const r = cos(h)/k**.75;
    basis.push(r*cos(k*a), r*sin(k*a));
  }
  let result = 0;
  for (const [weight, coefficients] of LOCAL_WEIGHTS) {
    let m = coefficients.reduce((value, c, i) => value + c*basis[i], 0);
    const mid = (m + PIVOT)/2;
    if (excess) m += 12.59 - 2.5*Math.log10(luminance(mid) + excess) - mid;
    result += weight*m;
  }
  return Number.isFinite(result) ? result : null;
}
