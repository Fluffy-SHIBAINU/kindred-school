/* Toy-town basemap and Kurzgesagt-style markers.
   Tiers, the panel, and the bots do not live here. */
window.MapStyle = (function () {
  const look = document.createElement("style");
  look.textContent = ".kz{background:transparent;border:0;padding:0;cursor:pointer;line-height:0}.kz-disc{display:block;width:16px;height:16px;border-radius:50%;border:3px solid #1a1a1a}.kz-green .kz-disc{background:#3DDC97}.kz-yellow .kz-disc{background:#FFD23F;width:18px;height:18px}.kz-stack{display:flex;flex-direction:column;align-items:center}.kz-ico svg{width:54px;height:54px;display:block}.kz-heat{animation:kzHeat 1.15s ease-in-out infinite;transform-origin:center}.kz-air{animation:kzDrift 2.2s ease-in-out infinite}.kz-breath{animation:kzPulse 1.4s ease-in-out infinite;transform-origin:center;transform-box:fill-box}.kz-ripple{animation:kzRipple 1.6s ease-out infinite;transform-origin:center;transform-box:fill-box}@keyframes kzHeat{50%{transform:translateY(-4px) scaleY(1.2)}}@keyframes kzDrift{50%{transform:translateX(6px)}}@keyframes kzPulse{50%{transform:scale(1.14)}}@keyframes kzRipple{0%{opacity:.85;transform:scale(.45)}100%{opacity:0;transform:scale(1.8)}}.kz-cluster{min-width:34px;height:34px;padding:0 8px;border-radius:999px;border:3px solid #1a1a1a;background:#fff;font:600 14px/1 'Inter Tight',sans-serif}.kz-cluster.kz-green{background:#3DDC97}.kz-cluster.kz-yellow{background:#FFD23F}.kz-cluster.kz-severe{background:#FF8B7B}@media (prefers-reduced-motion:reduce){.kz-heat,.kz-air,.kz-breath,.kz-ripple{animation:none}}";
  document.head.appendChild(look);
  const ICONS = {
    heat: '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="28" r="12" fill="#FFB703" stroke="#1A1A1A" stroke-width="3"/><g class="kz-heat" fill="none" stroke="#E85D04" stroke-width="3" stroke-linecap="round"><path d="M14 46c4-6 4-6 8 0s4 6 8 0 4-6 8 0 4 6 8 0"/><path d="M18 54c3-4 3-4 6 0s3 4 6 0 3-4 6 0 3 4 6 0"/></g></svg>',
    air: '<svg viewBox="0 0 64 64" aria-hidden="true"><g class="kz-air" fill="#D7E3EA" stroke="#1A1A1A" stroke-width="3"><ellipse cx="26" cy="34" rx="14" ry="10"/><ellipse cx="40" cy="30" rx="12" ry="9"/><rect x="16" y="34" width="30" height="10" rx="5"/></g></svg>',
    asthma: '<svg viewBox="0 0 64 64" aria-hidden="true"><g class="kz-breath"><rect x="26" y="10" width="12" height="28" rx="6" fill="#4CC9F0" stroke="#1A1A1A" stroke-width="3"/><rect x="22" y="36" width="20" height="16" rx="5" fill="#F8F4EC" stroke="#1A1A1A" stroke-width="3"/><rect x="28" y="40" width="8" height="6" rx="2" fill="#FF6B6B" stroke="#1A1A1A" stroke-width="2"/></g></svg>',
    water: '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M32 8c8 12 16 18 16 28a16 16 0 1 1-32 0c0-10 8-16 16-28z" fill="#4CC9F0" stroke="#1A1A1A" stroke-width="3"/><circle class="kz-ripple" cx="32" cy="46" r="10" fill="none" stroke="#1A1A1A" stroke-width="3"/></svg>'
  };

  let map = null;
  let pending = null;
  let nodes = [];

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
        "fill-extrusion-opacity": 0.92
      }
    });
  }

  function pin(tier, kinds) {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "kz kz-" + tier;
    if (tier === "severe") {
      el.innerHTML = '<span class="kz-stack">' + kinds.map((k) => '<span class="kz-ico">' + ICONS[k] + "</span>").join("") + "</span>";
    } else {
      el.innerHTML = '<span class="kz-disc"></span>';
    }
    return el;
  }

  function clusterEl(count, tier) {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "kz-cluster kz-" + tier;
    el.textContent = String(count);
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
        const el = pin(s.tier, s.kinds);
        el.addEventListener("click", (ev) => { ev.stopPropagation(); pending.onSelect(s.id); });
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
      const tier = severe ? "severe" : yellow ? "yellow" : "green";
      const lon = group.reduce((a, s) => a + s.lon, 0) / group.length;
      const lat = group.reduce((a, s) => a + s.lat, 0) / group.length;
      let el;
      if (group.length === 1 && severe) el = pin("severe", group[0].kinds);
      else if (group.length === 1) el = pin(group[0].tier, group[0].kinds);
      else el = clusterEl(group.length, tier);
      const target = group.length === 1 ? group[0].id : group.slice().sort((a, b) => (b.tier === "severe") - (a.tier === "severe"))[0].id;
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (group.length > 1 && zoom < 14) map.easeTo({ center: [lon, lat], zoom: Math.min(zoom + 2, 15), pitch: 50 });
        else pending.onSelect(target);
      });
      nodes.push(new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([lon, lat]).addTo(map));
    });
  }

  return {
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
        try { addExtrusion(map); } catch (err) { /* flat style is enough */ }
        render();
      });
      map.on("moveend", render);
      return map;
    },
    setSchools: function (list, mode, onSelect) {
      pending = {
        list: list.map((s) => ({ id: s.id, lat: s.lat, lon: s.lon, tier: s.tier, kinds: s.kinds || [] })),
        mode: mode,
        onSelect: onSelect
      };
      render();
    },
    flyTo: function (lat, lon) {
      if (!map) return;
      map.flyTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), 15.5), pitch: 52, duration: 700 });
    },
    fit: function (region) {
      if (!map) return;
      const box = region === "boston"
        ? [[-71.19, 42.23], [-70.98, 42.40]]
        : [[-73.5, 41.4], [-69.9, 42.9]];
      map.fitBounds(box, { padding: 36, pitch: region === "boston" ? 48 : 20, duration: 800 });
    }
  };
})();
