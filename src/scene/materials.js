// Vật liệu dùng chung. Tất cả dựa trên MeshStandard/MeshBasic + onBeforeCompile để xuất GLB vẫn được.
import * as THREE from 'three';

export const U = {
  uNight: { value: 0 },
  uTime: { value: 0 },
  uMask: { value: null },
  uMaskRect: { value: new THREE.Vector4(0, 0, 1, 1) },
  uRain: { value: 0 },
};

/** Vẽ khu vẽ (đa giác) vào một texture mặt nạ để cắt đường, sông, công viên đúng theo mép khu. */
export function makeMask(ring) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const S = 2048;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, S, S);
  g.fillStyle = '#fff';
  g.beginPath();
  ring.forEach(([x, y], i) => {
    const px = ((x - x0) / (x1 - x0)) * S, py = (1 - (y - y0) / (y1 - y0)) * S;
    i ? g.lineTo(px, py) : g.moveTo(px, py);
  });
  g.closePath(); g.fill();
  const tex = new THREE.CanvasTexture(cv);
  tex.flipY = true;
  tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
  U.uMask.value = tex;
  U.uMaskRect.value.set(x0, y0, x1 - x0, y1 - y0);
  return tex;
}

const CLIP_VERT_DECL = 'varying vec3 vWPos;\n';
const CLIP_VERT = `
  #ifdef USE_INSTANCING
    vWPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
  #else
    vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
  #endif
`;
const CLIP_FRAG_DECL = `varying vec3 vWPos;
uniform sampler2D uMask; uniform vec4 uMaskRect; uniform float uNight; uniform float uTime; uniform float uRain;
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash13(vec3 p3){ p3 = fract(p3 * .1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
`;
const CLIP_TEST = `
  {
    vec2 mUV = (vec2(vWPos.x, -vWPos.z) - uMaskRect.xy) / uMaskRect.zw;
    if (mUV.x < 0.0 || mUV.y < 0.0 || mUV.x > 1.0 || mUV.y > 1.0 || texture2D(uMask, mUV).r < 0.5) discard;
  }
`;

/**
 * Vá shader: thêm biến thế giới, (tuỳ chọn) cắt theo mặt nạ, và đoạn mã riêng.
 * opts: { clip, vertDecl, vertMain, fragDecl, fragColor (sau khi có diffuseColor), fragEmissive (sau emissive) }
 */
export function patch(mat, key, opts = {}, extra = null) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    if (extra) extra(sh);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + CLIP_VERT_DECL + (opts.vertDecl || ''))
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + CLIP_VERT + (opts.vertMain || ''));
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + CLIP_FRAG_DECL + (opts.fragDecl || ''))
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n' + (opts.clip ? CLIP_TEST : ''))
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + (opts.fragColor || ''));
    if (opts.fragPbr) {
      sh.fragmentShader = sh.fragmentShader.replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n' + opts.fragPbr);
    }
    if (opts.fragEmissive) {
      sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + opts.fragEmissive);
    }
    if (opts.fragEnd) {
      sh.fragmentShader = sh.fragmentShader.replace('#include <dithering_fragment>', '#include <dithering_fragment>\n' + opts.fragEnd);
    }
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

// ---------- Nhà: cửa sổ theo tầng, ban đêm sáng ngẫu nhiên ----------
export function buildingMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.02, envMapIntensity: 0.9 });
  m.name = 'nha';
  return patch(m, 'building', {
    vertDecl: 'attribute vec4 aInfo; varying vec4 vInfo;\n',
    vertMain: 'vInfo = aInfo;\n',
    fragDecl: 'varying vec4 vInfo;\nfloat gWin; float gLit; vec3 gLitCol;\n',
    fragColor: `
      gWin = 0.0; gLit = 0.0; gLitCol = vec3(0.0);
      float kind = vInfo.z;
      if (kind > 3.5) {
        // mái tôn xưởng: x dọc nóc, y ngang. Sóng tôn 0.25 m chạy ngang nóc (theo hướng dốc), sườn ngang mỗi 6 m, dải sáng ở mép
        float along = vInfo.x, across = vInfo.y;
        diffuseColor.rgb *= 0.9 + 0.1 * step(0.5, fract(along / 0.5));
        diffuseColor.rgb *= 1.0 - 0.25 * (1.0 - step(0.3, fract(along / 6.0) * 6.0));
      } else if (kind > 0.5) {
        float u = vInfo.x, v = vInfo.y, seed = vInfo.w;
        if (kind < 1.5) {
          // nhà thường: lưới cửa 3.2 m x 3.2 m, tầng trệt là cửa hàng (ô lớn)
          vec2 cell = vec2(u / 3.1, v / 3.2);
          vec2 f = fract(cell);
          float ground = step(v, 3.2);
          float w = step(0.2, f.x) * step(f.x, 0.8) * step(0.3, f.y) * step(f.y, 0.8);
          float shop = step(0.08, f.x) * step(f.x, 0.92) * step(0.06, f.y) * step(f.y, 0.72);
          gWin = mix(w, shop, ground);
          float h = hash13(vec3(floor(cell), seed * 97.0));
          gLit = step(0.5, h) * gWin;
          gLitCol = mix(vec3(1.0, 0.55, 0.2), vec3(0.82, 0.84, 0.78), step(0.88, fract(h * 13.7)));
          gLitCol = mix(gLitCol, vec3(1.0, 0.75, 0.42), ground);
          gLitCol *= 0.75 + 0.5 * fract(h * 7.1);
        } else if (kind > 2.5) {
          // nhà xưởng: vách tôn sóng, chân tường bê tông, dải kính lấy sáng 5.6–6.4 m, cửa cuốn ở chân tường
          diffuseColor.rgb *= 0.8 + 0.2 * step(0.5, fract(u / 0.6));
          diffuseColor.rgb *= 1.0 - 0.35 * (1.0 - step(0.25, fract(u / 6.0) * 6.0)); // cột thép mỗi 6 m
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.51, 0.52), 1.0 - step(1.2, v));
          float cellU = floor(u / 6.0);
          gWin = step(5.6, v) * step(v, 6.4) * step(0.04, fract(u / 6.0)) * step(fract(u / 6.0), 0.96);
          gLit = gWin * step(0.55, hash13(vec3(cellU, 3.0, seed * 31.0)));
          gLitCol = vec3(0.95, 0.92, 0.8);
          float bay = fract(u / 24.0), door = step(0.4, bay) * step(bay, 0.6) * step(v, 4.6) * step(0.45, hash13(vec3(floor(u / 24.0), 7.0, seed * 13.0)));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.45, 0.48) * (0.85 + 0.15 * step(0.5, fract(v / 0.35))), door);
        } else {
          // cao ốc kính: dải ngang theo tầng, ban đêm sáng thành băng
          vec2 cell = vec2(u / 1.6, v / 3.6);
          vec2 f = fract(cell);
          gWin = step(0.12, f.y) * step(f.y, 0.86) * step(0.06, f.x);
          float band = hash13(vec3(floor(v / 3.6), floor(u / 14.0), seed * 53.0));
          gLit = step(0.48, band) * gWin;
          gLitCol = mix(vec3(1.0, 0.7, 0.36), vec3(0.75, 0.82, 0.95), step(0.65, fract(band * 7.3)));
        }
        vec3 glass = (kind < 1.5) ? vec3(0.23, 0.30, 0.38) : (kind > 2.5) ? vec3(0.55, 0.68, 0.74) : vec3(0.32, 0.45, 0.58);
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(glass, diffuseColor.rgb * 0.5, 0.35), gWin * (kind < 1.5 ? 0.82 : 0.6));
        // ban đêm tường tối hơn để cửa nổi bật
        diffuseColor.rgb *= mix(1.0, 0.72, uNight * (1.0 - gWin));
      }
    `,
    // kính phản chiếu bầu trời (cần scene.environment): cao ốc kính mạnh nhất, cửa sổ nhà thường nhẹ
    fragPbr: `
      float glassK = kind > 1.5 && kind < 2.5 ? 1.0 : kind > 0.5 ? 0.6 : 0.0;
      roughnessFactor = mix(roughnessFactor, 0.08, gWin * glassK);
      metalnessFactor = mix(metalnessFactor, 0.85, gWin * glassK * (kind > 1.5 && kind < 2.5 ? 1.0 : 0.5));
    `,
    fragEmissive: `
      totalEmissiveRadiance += gLitCol * gLit * uNight * (kind < 1.5 ? 0.72 : kind > 2.5 ? 0.35 : 0.5);
    `,
  });
}

// ---------- Mặt đường / vỉa hè / vạch kẻ / đường ray ----------
// aRoad = (s dọc đường, offset ngang (m), nửa bề rộng, cờ). Cờ: 1 = không vạch (đĩa nối), 2 = đường ray, 4 = lối đi bộ, 8 = mặt dưới/hông cầu
export function roadMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  m.name = 'duong';
  return patch(m, 'road', {
    clip: true,
    vertDecl: 'attribute vec4 aRoad; varying vec4 vRoad;\n',
    vertMain: 'vRoad = aRoad;\n',
    fragDecl: 'varying vec4 vRoad;\n',
    fragColor: `
      {
        float s = vRoad.x, a = vRoad.y, hw = vRoad.z, fl = vRoad.w;
        float aa = abs(a);
        bool disc = mod(fl, 2.0) > 0.5;
        bool rail = mod(floor(fl / 2.0), 2.0) > 0.5;
        bool foot = mod(floor(fl / 4.0), 2.0) > 0.5;
        bool side = mod(floor(fl / 8.0), 2.0) > 0.5;
        bool zebra = mod(floor(fl / 64.0), 2.0) > 0.5;
        if (side) {
          // hông/mặt dưới cầu: bê tông
        } else if (zebra) {
          float st = step(0.45, fract((a + 50.0) / 1.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.92, 0.9), st * 0.92);
        } else if (rail) {
          float r1 = 1.0 - step(0.09, abs(aa - 1.18));
          float r2 = 1.0 - step(0.09, abs(aa - 2.62));
          float sleeper = step(0.55, fract(s / 0.7)) * (1.0 - step(3.2, aa)) * step(0.6, aa);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.75, sleeper);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.78, 0.8), max(r1, r2));
        } else if (!foot) {
          float sw = hw >= 5.5 ? (hw >= 7.0 ? 1.9 : 1.2) : 0.0;
          bool nosw = mod(floor(fl / 16.0), 2.0) > 0.5; // đĩa nối ở chỗ gấp: không vẽ viền vỉa hè
          float sidewalk = step(hw - sw, aa) * step(0.01, sw) * (nosw ? 0.0 : 1.0);
          float curb = sidewalk * (1.0 - step(0.18, aa - (hw - sw)));
          vec3 paving = vec3(0.80, 0.76, 0.69);
          float tile = step(0.92, fract(s / 1.2)) + step(0.92, fract((aa) / 1.2));
          paving *= 1.0 - 0.06 * clamp(tile, 0.0, 1.0);
          if (!disc) {
            float dash = step(0.5, fract(s / 6.0));
            float center = (1.0 - step(0.12, aa)) * dash * step(3.4, hw);
            float lanes = (1.0 - step(0.1, abs(aa - (hw - sw) * 0.5))) * dash * step(6.0, hw);
            float edge = (1.0 - step(0.1, abs(aa - (hw - sw - 0.35)))) * step(5.0, hw);
            float mark = max(center, max(lanes, edge));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.93, 0.9), mark * 0.9);
          }
          diffuseColor.rgb = mix(diffuseColor.rgb, paving, sidewalk);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.6, 0.57), curb);
        }
        diffuseColor.rgb *= 1.0 - 0.35 * uRain * (1.0 - step(0.5, float(side)));
      }
    `,
  });
}

/** Vầng sáng đèn đường ban đêm (cộng sáng), dọc theo các trục đường. */
export function glowMaterial() {
  const m = new THREE.MeshBasicMaterial({ color: 0xff9a45, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  return patch(m, 'glow', {
    clip: true,
    vertDecl: 'attribute vec4 aRoad; varying vec4 vRoad;\n',
    vertMain: 'vRoad = aRoad;\n',
    fragDecl: 'varying vec4 vRoad;\n',
    fragEnd: `
      {
        float across = clamp(abs(vRoad.y) / vRoad.z, 0.0, 1.0);
        // hoà trộn cộng (SRC_ALPHA, ONE): chỉ nhân alpha một lần. Quầng đèn cụ thể do cột đèn vẽ riêng.
        float a = pow(1.0 - across, 1.5) * uNight * 0.62;
        gl_FragColor = vec4(gl_FragColor.rgb, a);
      }
    `,
  });
}

/** Lớp giao thông: vạch màu theo mức ùn (xanh/cam/đỏ), tự phát sáng. */
export function trafficMaterial() {
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, toneMapped: false });
  return patch(m, 'traffic', {
    clip: true,
    vertDecl: 'attribute vec4 aRoad; varying vec4 vRoad;\n',
    vertMain: 'vRoad = aRoad;\n',
    fragDecl: 'varying vec4 vRoad;\n',
    fragEnd: `
      {
        float across = clamp(abs(vRoad.y) / vRoad.z, 0.0, 1.0);
        float core = 1.0 - smoothstep(0.35, 1.0, across);
        gl_FragColor.a *= core * 0.95;
        gl_FragColor.rgb *= mix(0.95, 1.1, uNight);
      }
    `,
  });
}

// ---------- Mặt nước: gợn sóng nhẹ ----------
export function waterMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0x4d92d4, roughness: 0.25, metalness: 0.15, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  m.name = 'nuoc';
  return patch(m, 'water', {
    clip: true,
    fragColor: `
      {
        vec2 p = vec2(vWPos.x, vWPos.z);
        float w = sin(p.x * 0.35 + uTime * 1.3) * sin(p.y * 0.29 - uTime * 1.1) + sin((p.x + p.y) * 0.17 + uTime * 0.7);
        diffuseColor.rgb *= 0.93 + 0.06 * w;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.12, 0.32), uNight * 0.55);
      }
    `,
  });
}

/** Mảng xanh, quảng trường... (màu theo đỉnh), cắt theo mép khu. */
export function flatMaterial(key = 'flat') {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  m.name = 'mang-xanh';
  return patch(m, key, { clip: true });
}

// ---------- Xe: đèn pha/đèn hậu sáng ban đêm ----------
export function vehicleMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.25 });
  m.name = 'xe';
  return patch(m, 'vehicle', {
    vertDecl: 'attribute float aLamp; varying float vLamp;\n',
    vertMain: 'vLamp = aLamp;\n',
    fragDecl: 'varying float vLamp;\n',
    fragColor: `
      if (vLamp > 0.5) diffuseColor.rgb = vLamp < 1.5 ? vec3(0.95, 0.95, 0.85) : vec3(0.75, 0.1, 0.08);
    `,
    fragEmissive: `
      if (vLamp > 0.5) totalEmissiveRadiance += (vLamp < 1.5 ? vec3(1.0, 0.92, 0.7) * 3.0 : vec3(1.0, 0.1, 0.05) * 2.2) * uNight;
    `,
  });
}

// ---------- Cột đèn: bóng đèn tự sáng ban đêm ----------
export function lampMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3 });
  m.name = 'den';
  return patch(m, 'lamp', {
    vertDecl: 'attribute float aLamp; varying float vLamp;\n',
    vertMain: 'vLamp = aLamp;\n',
    fragDecl: 'varying float vLamp;\n',
    fragEmissive: `
      if (vLamp > 0.5) totalEmissiveRadiance += vec3(1.0, 0.72, 0.38) * 4.0 * uNight;
    `,
  });
}

/** Quầng sáng tròn dưới mỗi cột đèn (cộng sáng, chỉ hiện ban đêm). */
export function lampPoolMaterial() {
  const m = new THREE.MeshBasicMaterial({ color: 0xffa24d, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
  return patch(m, 'lampPool', {
    clip: true,
    vertDecl: 'attribute vec2 aQuad; varying vec2 vQuad;\n',
    vertMain: 'vQuad = aQuad;\n',
    fragDecl: 'varying vec2 vQuad;\n',
    fragEnd: `
      {
        float d = length(vQuad - 0.5) * 2.0;
        float a = pow(clamp(1.0 - d, 0.0, 1.0), 2.0) * uNight * 0.75;
        gl_FragColor = vec4(gl_FragColor.rgb, a);
      }
    `,
  });
}
