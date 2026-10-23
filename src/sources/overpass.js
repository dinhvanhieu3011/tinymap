// Overpass API: hỏi máy chính trước; nếu 7 giây chưa trả lời (hoặc lỗi) thì hỏi thêm 2 máy dự phòng,
// máy nào trả kết quả hợp lệ trước thì dùng, các yêu cầu còn lại bị huỷ.

export const MIRRORS = [
  { name: 'overpass-api.de', url: 'https://overpass-api.de/api/interpreter' },
  { name: 'overpass.private.coffee', url: 'https://overpass.private.coffee/api/interpreter' },
  { name: 'maps.mail.ru', url: 'https://maps.mail.ru/osm/tools/overpass/api/interpreter' },
];
export const FALLBACK_DELAY_MS = 7000;

export function buildQuery(s, w, n, e) {
  const bb = `${s},${w},${n},${e}`;
  return `[out:json][timeout:90][bbox:${bb}];
(
  way["building"];
  relation["building"];
  way["building:part"];
  way["highway"];
  way["railway"~"^(rail|light_rail|subway|tram|monorail|narrow_gauge)$"];
  way["natural"~"^(water|wood|scrub|grassland|wetland|sand|beach)$"];
  relation["natural"~"^(water|wood|wetland)$"];
  way["water"];
  way["waterway"];
  relation["waterway"="riverbank"];
  way["landuse"~"^(reservoir|basin|grass|forest|meadow|recreation_ground|village_green|cemetery|orchard|farmland)$"];
  relation["landuse"~"^(reservoir|basin|grass|forest|recreation_ground)$"];
  way["leisure"~"^(park|garden|pitch|playground|golf_course|stadium|track|nature_reserve|swimming_pool)$"];
  relation["leisure"~"^(park|garden|nature_reserve)$"];
  way["barrier"~"^(wall|fence|city_wall|retaining_wall)$"];
  way["man_made"~"^(bridge|pier)$"];
  nwr["amenity"~"^(place_of_worship|police|townhall|hospital|university|marketplace)$"];
  nwr["historic"];
  nwr["tourism"~"^(attraction|museum|viewpoint)$"];
  node["natural"="tree"];
);
out body geom qt;`;
}

export function fetchOverpass(query, { onEvent } = {}) {
  const emit = (type, data) => { try { onEvent && onEvent(type, data); } catch { /* bỏ qua */ } };
  return new Promise((resolve, reject) => {
    const controllers = [];
    const errors = [];
    let launched = 0, finished = 0, settled = false;
    const t0 = performance.now();

    const launch = (i) => {
      if (i >= MIRRORS.length || controllers[i]) return;
      const ctrl = new AbortController();
      controllers[i] = ctrl;
      launched++;
      const m = MIRRORS[i];
      emit('start', { mirror: m.name, at: performance.now() - t0 });
      fetch(m.url, {
        method: 'POST',
        body: 'data=' + encodeURIComponent(query),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        signal: ctrl.signal,
      })
        .then(async res => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const json = await res.json();
          if (!json || !Array.isArray(json.elements)) throw new Error('phản hồi không hợp lệ');
          if (json.remark && /runtime error|timed out|out of memory/i.test(json.remark)) throw new Error(json.remark);
          return json;
        })
        .then(json => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          controllers.forEach((c, k) => { if (c && k !== i) c.abort(); });
          emit('win', { mirror: m.name, ms: performance.now() - t0 });
          resolve({ json, mirror: m.name, ms: performance.now() - t0 });
        })
        .catch(err => {
          finished++;
          if (settled) return;
          errors.push(`${m.name}: ${err.message}`);
          emit('fail', { mirror: m.name, error: err.message });
          // Máy chính lỗi sớm thì gọi dự phòng ngay, không chờ đủ 7 giây.
          if (i === 0) { clearTimeout(timer); launch(1); launch(2); }
          if (finished >= MIRRORS.length || (finished >= launched && launched >= MIRRORS.length)) {
            settled = true;
            reject(new Error('Không máy Overpass nào trả lời được. ' + errors.join(' · ')));
          }
        });
    };

    const timer = setTimeout(() => {
      emit('fallback', { after: FALLBACK_DELAY_MS });
      launch(1); launch(2);
    }, FALLBACK_DELAY_MS);
    launch(0);
  });
}
