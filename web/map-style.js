/* Toy-town basemap, Ghibli far zoom, and Kurzgesagt-style markers.
   Tiers, the panel, and the bots do not live here. */
window.MapStyle = (function () {
  const look = document.createElement("style");
  look.textContent = ".kz{background:transparent;border:0;padding:0;cursor:pointer;line-height:0}.kz-disc{display:block;width:16px;height:16px;border-radius:50%;border:3px solid #1a1a1a}.kz-green .kz-disc{background:#3DDC97}.kz-yellow .kz-disc{background:#FFD23F;width:18px;height:18px}.kz-stack{display:flex;flex-direction:column;align-items:center}.kz-ico svg{width:54px;height:54px;display:block}.kz-heat{animation:kzHeat 1.15s ease-in-out infinite;transform-origin:center}.kz-air{animation:kzDrift 2.2s ease-in-out infinite}.kz-breath{animation:kzPulse 1.4s ease-in-out infinite;transform-origin:center;transform-box:fill-box}.kz-ripple{animation:kzRipple 1.6s ease-out infinite;transform-origin:center;transform-box:fill-box}@keyframes kzHeat{50%{transform:translateY(-4px) scaleY(1.2)}}@keyframes kzDrift{50%{transform:translateX(6px)}}@keyframes kzPulse{50%{transform:scale(1.14)}}@keyframes kzRipple{0%{opacity:.85;transform:scale(.45)}100%{opacity:0;transform:scale(1.8)}}.kz-cluster{min-width:34px;height:34px;padding:0 8px;border-radius:999px;border:3px solid #1a1a1a;background:#fff;font:600 14px/1 'Inter Tight',sans-serif}.kz-cluster.kz-green{background:#3DDC97}.kz-cluster.kz-yellow{background:#FFD23F}.kz-cluster.kz-severe{background:#FF8B7B}.ghibli-veil{position:absolute;inset:0;z-index:1;pointer-events:none;mix-blend-mode:multiply;background-repeat:repeat,no-repeat;background-size:220px 220px,cover}.maplibregl-marker{z-index:3}.maplibregl-control-container{z-index:4}@media (prefers-reduced-motion:reduce){.kz-heat,.kz-air,.kz-breath,.kz-ripple{animation:none}}";
  document.head.appendChild(look);

  const TOY = {
    land: "#F4EBD0", water: "#7EC8E3", grass: "#A8D5A2", wood: "#6BAA5E", sand: "#F6E3B4",
    road: "#FFFFFF", road_casing: "#D9C9A3", major_road: "#FFE8A3", major_road_casing: "#E0B85C",
    rail: "#B8B2A7", label: "#2B2D42", label_halo: "#FFFFFF", building: "#E8DCBE", building_outline: "#D9C9A3"
  };
  const GHIBLI = {
    land: "#F6E7C9", water: "#9FC0D6", grass: "#D7E6C6", wood: "#C5D7AE", sand: "#F4E6C8",
    road: "#F3E6D0", road_casing: "#E6D3B4", major_road: "#EBD7B0", major_road_casing: "#E4C99A",
    rail: "#DDD4C8", label: "#6B5344", label_halo: "#FBF3E6", building: "#F4E6D2", building_outline: "#E7D5BC"
  };
  const QUIET_ROADS = ["road-service", "road-service-casing", "road-minor", "road-minor-casing", "path", "path-casing", "rail-sleepers"];

  const ICONS = {
    heat: '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="28" r="12" fill="#FFB703" stroke="#1A1A1A" stroke-width="3"/><g class="kz-heat" fill="none" stroke="#E85D04" stroke-width="3" stroke-linecap="round"><path d="M14 46c4-6 4-6 8 0s4 6 8 0 4-6 8 0 4 6 8 0"/><path d="M18 54c3-4 3-4 6 0s3 4 6 0 3-4 6 0 3 4 6 0"/></g></svg>',
    air: '<svg viewBox="0 0 64 64" aria-hidden="true"><g class="kz-air" fill="#D7E3EA" stroke="#1A1A1A" stroke-width="3"><ellipse cx="26" cy="34" rx="14" ry="10"/><ellipse cx="40" cy="30" rx="12" ry="9"/><rect x="16" y="34" width="30" height="10" rx="5"/></g></svg>',
    asthma: '<svg viewBox="0 0 64 64" aria-hidden="true"><g class="kz-breath"><rect x="26" y="10" width="12" height="28" rx="6" fill="#4CC9F0" stroke="#1A1A1A" stroke-width="3"/><rect x="22" y="36" width="20" height="16" rx="5" fill="#F8F4EC" stroke="#1A1A1A" stroke-width="3"/><rect x="28" y="40" width="8" height="6" rx="2" fill="#FF6B6B" stroke="#1A1A1A" stroke-width="2"/></g></svg>',
    water: '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M32 8c8 12 16 18 16 28a16 16 0 1 1-32 0c0-10 8-16 16-28z" fill="#4CC9F0" stroke="#1A1A1A" stroke-width="3"/><circle class="kz-ripple" cx="32" cy="46" r="10" fill="none" stroke="#1A1A1A" stroke-width="3"/></svg>'
  };

  let map = null;
  let pending = null;
  let nodes = [];
  let veil = null;
  let queuedFit = null;

  function applyFit(box) {
    if (!map || !box || !box.length) return;
    if (box.length === 1) {
      map.flyTo({ center: [box[0].lon, box[0].lat], zoom: 14.2, duration: 800 });
      return;
    }
    const bounds = new maplibregl.LngLatBounds();
    box.forEach((p) => bounds.extend([p.lon, p.lat]));
    map.fitBounds(bounds, { padding: 80, maxZoom: 14.5, duration: 800 });
  }
  let pitching = false;

  function styleOrFallback() {
    try {
      if (window.ToyTownGL && ToyTownGL.toytownStyle) {
        return ToyTownGL.toytownStyle({ theme: "pastel" });
      }
    } catch (err) { /* use the flat pastel style */ }
    return {
      version: 8,
      glyphs: "https://tiles.versatiles.org/assets/glyphs/{fontstack}/{range}.pbf",
      sources: { ofm: { type: "vector", url: "https://tiles.openfreemap.org/planet" } },
      layers: [
        { id: "bg", type: "background", paint: { "background-color": "#F4EBD0" } },
        { id: "water", type: "fill", source: "ofm", "source-layer": "water", paint: { "fill-color": "#7EC8E3" } },
        { id: "park", type: "fill", source: "ofm", "source-layer": "landuse", filter: ["in", "class", "park", "grass", "garden"], paint: { "fill-color": "#A8D5A2" } },
        { id: "road", type: "line", source: "ofm", "source-layer": "transportation", paint: { "line-color": "#FFFFFF", "line-width": 3 } },
        { id: "buildings", type: "fill-extrusion", source: "ofm", "source-layer": "building", paint: {
          "fill-extrusion-color": "#F6D2C4",
          "fill-extrusion-height": ["coalesce", ["get", "render_height"], 10],
          "fill-extrusion-opacity": 0.95
        } }
      ]
    };
  }

  function zoomColor(far, near) {
    return ["interpolate", ["linear"], ["zoom"], 11, far, 13, near];
  }

  function fadeIn() {
    return ["interpolate", ["linear"], ["zoom"], 11, 0, 13, 1];
  }

  function paintColor(m, id, prop, far, near) {
    if (!m.getLayer(id)) return;
    try { m.setPaintProperty(id, prop, zoomColor(far, near)); } catch (err) { /* leave the layer */ }
  }

  function applyGhibli(m) {
    const style = m.getStyle() || {};
    const meta = (style.metadata && style.metadata["toytown:colors"]) || {};
    const palette = (style.metadata && style.metadata["toytown:palette"]) || TOY;
    Object.keys(meta).forEach((key) => {
      const split = key.split("/");
      const id = split[0];
      const prop = split.slice(1).join("/");
      const name = meta[key];
      const near = palette[name] || TOY[name];
      const far = GHIBLI[name];
      if (near && far) paintColor(m, id, prop, far, near);
    });
    paintColor(m, "background", "background-color", GHIBLI.land, palette.land || TOY.land);
    paintColor(m, "bg", "background-color", GHIBLI.land, TOY.land);
    paintColor(m, "water", "fill-color", GHIBLI.water, palette.water || TOY.water);
    paintColor(m, "park", "fill-color", GHIBLI.grass, TOY.grass);
    paintColor(m, "road", "line-color", GHIBLI.road, TOY.road);
    QUIET_ROADS.forEach((id) => {
      if (!m.getLayer(id)) return;
      try { m.setPaintProperty(id, "line-opacity", fadeIn()); } catch (err) { /* keep the road */ }
    });
    ["toytown-base-buildings", "buildings"].forEach((id) => {
      if (!m.getLayer(id)) return;
      try { m.setPaintProperty(id, "fill-opacity", ["interpolate", ["linear"], ["zoom"], 12.2, 0, 13, 1]); } catch (err) { /* flat is fine */ }
    });
    const layers = style.layers || [];
    const water = layers.find((l) => l["source-layer"] === "water");
    if (water && water.source && !m.getLayer("ghibli-water-deep")) {
      const above = layers[layers.findIndex((l) => l.id === water.id) + 1];
      try { m.setPaintProperty(water.id, "fill-opacity", ["interpolate", ["linear"], ["zoom"], 11, 0.8, 13, 1]); } catch (err) { /* opaque water is fine */ }
      m.addLayer({
        id: "ghibli-water-deep",
        type: "fill",
        source: water.source,
        "source-layer": "water",
        paint: {
          "fill-color": "#4F79A0",
          "fill-opacity": ["interpolate", ["linear"], ["zoom"], 11, 1, 13, 0]
        }
      }, water.id);
      m.addLayer({
        id: "ghibli-water-shine",
        type: "fill",
        source: water.source,
        "source-layer": "water",
        paint: {
          "fill-color": "#E7F4FA",
          "fill-opacity": ["interpolate", ["linear"], ["zoom"], 11, 0.45, 13, 0]
        }
      }, above && above.id);
    }
  }

  function paperUrl() {
    const canvas = document.createElement("canvas");
    canvas.width = 180;
    canvas.height = 180;
    const pen = canvas.getContext("2d");
    const img = pen.createImageData(180, 180);
    for (let i = 0; i < img.data.length; i += 4) {
      const n = Math.random();
      const v = 214 + Math.floor(n * 36);
      img.data[i] = v;
      img.data[i + 1] = v - 10;
      img.data[i + 2] = v - 28;
      img.data[i + 3] = 18 + Math.floor(n * 46);
    }
    pen.putImageData(img, 0, 0);
    return canvas.toDataURL("image/png");
  }

  function addVeil(m) {
    veil = document.createElement("div");
    veil.className = "ghibli-veil";
    veil.style.backgroundImage = "url(" + paperUrl() + "), linear-gradient(180deg, rgba(255, 186, 110, 0.34), rgba(255, 228, 186, 0.08) 46%, rgba(96, 132, 150, 0.08))";
    m.getContainer().appendChild(veil);
    syncLook();
  }

  function ghibliAmount(zoom) {
    if (zoom <= 11) return 1;
    if (zoom >= 13) return 0;
    return (13 - zoom) / 2;
  }

  function syncLook() {
    if (!map || !veil) return;
    veil.style.opacity = String(ghibliAmount(map.getZoom()));
  }

  function settlePitch() {
    if (!map || pitching) return;
    const want = Math.round(50 * (1 - ghibliAmount(map.getZoom())));
    if (Math.abs(map.getPitch() - want) < 4) return;
    pitching = true;
    map.easeTo({ pitch: want, duration: 280 });
    map.once("moveend", () => { pitching = false; });
  }

  function addExtrusion(m) {
    const layers = (m.getStyle().layers || []);
    const base = layers.find((l) => l["source-layer"] === "building" || (l.id || "").indexOf("building") >= 0);
    if (!base || m.getLayer("kz-extrude")) return;
    m.addLayer({
      id: "kz-extrude",
      type: "fill-extrusion",
      source: base.source,
      "source-layer": "building",
      minzoom: 13,
      paint: {
        "fill-extrusion-color": "#F7D7C8",
        "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 13, 0, 15, ["coalesce", ["get", "render_height"], 12]],
        "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
        "fill-extrusion-opacity": ["interpolate", ["linear"], ["zoom"], 13, 0, 13.8, 0.92]
      }
    });
  }

  function schoolSvg(tier, px) {
    const fill = { green: "#3DDC97", yellow: "#E0B325", severe: "#E07A6A", unsure: "#C5C5BE" }[tier] || "#3DDC97";
    const size = px || 30;
    return '<svg class="kz-house" width="' + size + '" height="' + size + '" viewBox="0 0 32 32" aria-hidden="true">' +
      '<path d="M4 15 L16 4 L28 15 V28 H4 Z" fill="' + fill + '" stroke="#fff" stroke-width="2"/>' +
      '<path d="M16 4 V1.5" stroke="#fff" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M16 2.2 h7 v4 h-7 z" fill="' + fill + '" stroke="#fff" stroke-width="1.5"/>' +
      '<rect x="13.2" y="18" width="5.6" height="10" rx="0.6" fill="#fff"/>' +
      "</svg>";
  }

  const MARKER_STATE = { green: "good", yellow: "watch", severe: "action", unsure: "unknown" };

  function markerDelay(id) {
    const text = String(id || "");
    let n = 0;
    for (let i = 0; i < text.length; i++) n = (n + text.charCodeAt(i) * (i + 1)) % 7;
    return (n * 0.18).toFixed(2) + "s";
  }

  function markerImg(cls, webp, png, w, h) {
    return '<img class="' + cls + '" src="' + webp + '" width="' + w + '" height="' + h + '" alt="" onerror="this.onerror=null;this.src=\'' + png + '\'">';
  }

  function issueBadges(state, kinds) {
    if (state !== "watch" && state !== "action") return "";
    const allowed = ["heat", "air", "asthma", "water", "old-inspection"];
    const ids = [];
    (kinds || []).forEach((id) => { if (allowed.indexOf(id) >= 0 && ids.indexOf(id) < 0) ids.push(id); });
    if (!ids.length) return "";
    const shown = ids.slice(0, 2);
    const extra = ids.length - shown.length;
    const imgs = shown.map((id) => markerImg("ks-badge ks-badge--" + id, "badges/96/" + id + ".webp", "badges/96/" + id + ".png", 22, 22)).join("");
    const more = extra ? '<span class="ks-badge-more">+' + extra + "</span>" : "";
    return '<span class="ks-badges" aria-hidden="true">' + imgs + more + "</span>";
  }

  function pin(tier, kinds, name, zoom, dim, selected, id) {
    const el = document.createElement("button");
    el.type = "button";
    const state = MARKER_STATE[tier] || "unknown";
    el.className = "kz ks-marker ks-marker--" + state + (selected ? " ks-marker--selected" : "") + (dim ? " kz-dim" : "");
    el.style.setProperty("--delay", markerDelay(id));
    const plain = String(name || "School").replace(/[\u202A-\u202E\u2066-\u2069\u200E\u200F]/g, "");
    const safe = plain.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const allowed = ["heat", "air", "asthma", "water", "old-inspection"];
    const seen = [];
    (kinds || []).forEach((kind) => { if (allowed.indexOf(kind) >= 0 && seen.indexOf(kind) < 0) seen.push(kind); });
    const extra = seen.length > 2 ? "+" + (seen.length - 2) : "";
    const label = extra ? extra + " " + plain : plain;
    el.title = label;
    el.setAttribute("aria-label", label);
    if (dim) el.disabled = true;
    const face = markerImg("ks-marker-building", "markers/128/" + state + ".webp", "markers/128/" + state + ".png", 44, 44);
    const shadow = markerImg("ks-marker-shadow", "markers/shadow.webp", "markers/shadow.png", 36, 12);
    el.innerHTML = '<span class="ks-marker-ring" aria-hidden="true"></span>' + shadow + face + issueBadges(state, kinds) + (extra ? " " : "") + '<span class="kz-name">' + safe + "</span>";
    return el;
  }

  function armMarker(el, id) {
    if (id) el.dataset.open = id;
    const keep = (ev) => ev.stopPropagation();
    el.addEventListener("pointerdown", keep);
    el.addEventListener("mousedown", keep);
    el.addEventListener("touchstart", keep, { passive: true });
    let openedAt = 0;
    const openIt = (ev) => {
      if (el.disabled || el.classList.contains("kz-dim")) return;
      const now = Date.now();
      if (now - openedAt < 350) return;
      openedAt = now;
      ev.preventDefault();
      ev.stopPropagation();
      if (!id || !pending || !pending.onSelect) return;
      pending.onSelect(id);
    };
    el.addEventListener("click", openIt);
    el.addEventListener("pointerup", openIt);
  }

  function clusterEl(count, tier) {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "kz-cluster kz-" + tier;
    const visible = String(count);
    const label = visible + (count === 1 ? " school" : " schools");
    el.textContent = label;
    el.setAttribute("aria-label", label);
    el.title = label;
    return el;
  }

  function cell(zoom) {
    if (zoom >= 14) return 0;
    if (zoom >= 12) return 0.012;
    if (zoom >= 10) return 0.04;
    if (zoom >= 8) return 0.12;
    return 0.4;
  }

  function clearNodes() {
    nodes.forEach((n) => n.remove());
    nodes = [];
  }

  function render() {
    if (!map || !pending) return;
    clearNodes();
    const zoom = map.getZoom();
    const size = cell(zoom);
    const bounds = map.getBounds();
    const items = pending.list.filter((s) => bounds.contains([s.lon, s.lat]));
    if (!size) {
      items.forEach((s) => {
        const el = pin(s.tier, s.kinds, s.name, zoom, s.dim, s.selected, s.id);
        if (!s.dim) armMarker(el, s.id);
        nodes.push(new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat([s.lon, s.lat]).addTo(map));
      });
      return;
    }
    const groups = new Map();
    items.forEach((s) => {
      const key = Math.floor(s.lon / size) + ":" + Math.floor(s.lat / size);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(s);
    });
    groups.forEach((group) => {
      const severe = group.some((s) => s.tier === "severe");
      const yellow = group.some((s) => s.tier === "yellow");
      const green = group.some((s) => s.tier === "green");
      const tier = severe ? "severe" : yellow ? "yellow" : green ? "green" : "unsure";
      const lon = group.reduce((a, s) => a + s.lon, 0) / group.length;
      const lat = group.reduce((a, s) => a + s.lat, 0) / group.length;
      const dim = group.every((s) => s.dim);
      let el;
      if (group.length === 1 && severe) el = pin("severe", group[0].kinds, group[0].name, zoom, dim, group[0].selected, group[0].id);
      else if (group.length === 1) el = pin(group[0].tier, group[0].kinds, group[0].name, zoom, dim, group[0].selected, group[0].id);
      else el = clusterEl(group.length, tier);
      if (dim) el.classList.add("kz-dim");
      const inScope = group.filter((s) => !s.dim);
      const target = (inScope[0] || group[0]).id;
      if (dim) {
        el.disabled = true;
      } else if (group.length === 1) armMarker(el, target);
      else {
        el.addEventListener("pointerdown", (ev) => ev.stopPropagation());
        el.addEventListener("mousedown", (ev) => ev.stopPropagation());
        el.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (zoom < 14) map.easeTo({ center: [lon, lat], zoom: Math.min(zoom + 2, 15) });
          else if (pending && pending.onSelect) pending.onSelect(target);
        });
      }
      nodes.push(new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([lon, lat]).addTo(map));
    });
  }

  return {
    schoolIcon: function (tier) {
      const state = MARKER_STATE[tier] || "unknown";
      return markerImg("ks-legend", "markers/128/" + state + ".webp", "markers/128/" + state + ".png", 22, 22);
    },
    mount: function (id) {
      map = new maplibregl.Map({
        container: id,
        style: styleOrFallback(),
        center: [-71.07, 42.315],
        zoom: 12.2,
        pitch: 50,
        bearing: -18,
        maxPitch: 60
      });
      map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-left");
      map.on("load", () => {
        try { applyGhibli(map); } catch (err) { /* keep the pastel base */ }
        try { addExtrusion(map); } catch (err) { /* flat style is enough */ }
        addVeil(map);
        render();
        if (queuedFit && queuedFit.length) {
          const box = queuedFit;
          queuedFit = null;
          applyFit(box);
        }
      });
      map.on("zoom", syncLook);
      map.on("zoomend", settlePitch);
      map.on("moveend", render);
      return map;
    },
    setSchools: function (list, mode, onSelect) {
      pending = {
        list: list.map((s) => ({ id: s.id, lat: s.lat, lon: s.lon, tier: s.tier, kinds: s.kinds || [], name: s.name || "", dim: !!s.dim, selected: !!s.selected })),
        mode: mode,
        onSelect: onSelect
      };
      render();
    },
    flyTo: function (lat, lon) {
      if (!map) return;
      map.flyTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), 15.5), pitch: 52, duration: 700 });
    },
    inspect: function () {
      if (!map) return {};
      const ids = ["road-minor", "road-major", "road-service", "water", "background", "toytown-base-buildings", "ghibli-water-deep"];
      const paint = {};
      ids.forEach((id) => {
        if (!map.getLayer(id)) { paint[id] = "missing"; return; }
        paint[id] = map.getPaintProperty(id, "line-opacity") || map.getPaintProperty(id, "fill-opacity") || map.getPaintProperty(id, "background-color") || "set";
      });
      return { zoom: map.getZoom(), pitch: map.getPitch(), paint: paint };
    },
    ease: function (opts) {
      if (!map) return;
      map.easeTo(Object.assign({ duration: 700 }, opts || {}));
    },
    fitSchools: function (points) {
      const box = points || [];
      if (!map || !map.isStyleLoaded()) { queuedFit = box; return; }
      applyFit(box);
    },
    fit: function (region) {
      if (!map) return;
      const box = region === "boston"
        ? [[-71.19, 42.23], [-70.98, 42.40]]
        : [[-73.5, 41.4], [-69.9, 42.9]];
      map.fitBounds(box, { padding: 36, pitch: region === "boston" ? 48 : 0, duration: 800 });
    }
  };
})();
