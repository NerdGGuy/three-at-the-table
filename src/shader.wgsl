struct U { scale: vec2f, px: f32, spare: f32, pal: array<vec4f, 16> };
@group(0) @binding(0) var<uniform> u: U;
struct VO {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) a: vec4f,
  @location(2) @interpolate(flat) b: vec4f,
};
@vertex fn vs(@builtin(vertex_index) vi: u32, @location(0) a: vec4f, @location(1) b: vec4f) -> VO {
  var corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0));
  let ext = a.z + u.px * 2.0;
  var o: VO;
  o.uv = corners[vi] * ext;
  o.pos = vec4f((a.xy + o.uv) * u.scale, 0.0, 1.0);
  o.a = a;
  o.b = b;
  return o;
}
// signed distance to a pointy-top hexagon with circumradius r
fn sdHex(p: vec2f, r: f32) -> f32 {
  let k = vec3f(-0.8660254, 0.5, 0.57735027);
  let ap = r * 0.8660254;
  var q = abs(p.yx);
  q = q - 2.0 * min(dot(k.xy, q), 0.0) * k.xy;
  q = q - vec2f(clamp(q.x, -k.z * ap, k.z * ap), ap);
  return length(q) * sign(q.y);
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let shape = i32(i.a.w + 0.5);
  let r = max(i.a.z, 0.0001);
  let col = u.pal[i32(i.b.x + 0.5)].rgb;
  let n = i.uv / r;
  let dc = length(i.uv) - r;
  var d = dc;
  var rgb = col;
  if (shape == 1) {
    d = abs(dc + i.b.z * 0.5) - i.b.z * 0.5;
  } else if (shape == 2) {
    d = sdHex(i.uv, r);
  } else if (shape == 3) {
    d = abs(sdHex(i.uv, r) + i.b.z * 0.5) - i.b.z * 0.5;
  } else if (shape == 4) {
    let hl = 1.0 - smoothstep(0.0, 0.95, length(n - vec2f(-0.28, -0.34)));
    let rim = smoothstep(0.55, 1.0, length(n));
    rgb = col * (0.86 + 0.18 * hl) + vec3f(0.2) * hl * hl * hl;
    rgb = rgb * (1.0 - 0.3 * rim);
  } else if (shape == 5) {
    let lip = smoothstep(0.72, 0.96, length(n));
    let low = smoothstep(-0.2, 1.0, n.y);
    rgb = mix(col, vec3f(0.22, 0.26, 0.34) + vec3f(0.1) * low, lip);
  } else if (shape == 6) {
    let h = sdHex(i.uv, r);
    d = h;
    rgb = col * mix(1.04, 0.9, smoothstep(-r, r, i.uv.y));
    rgb = rgb * (1.0 - 0.16 * smoothstep(-0.16 * r, -0.03 * r, h));
  }
  let aa = u.px * 0.75;
  let cov = 1.0 - smoothstep(-aa, aa, d);
  return vec4f(rgb, cov * i.b.y);
}
