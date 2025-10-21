import React, { useEffect, useMemo, useRef, useState } from "react";
import { geoEqualEarth, geoPath } from "d3-geo";
import { zoom, zoomIdentity } from "d3-zoom";
import { select } from "d3-selection";

const GEOJSON_URL = "/world-countries-50m.geo.json"; // 50m conseillé (net en zoom)

const PALETTE = [
  "rgba(59,130,246,0.35)",
  "rgba(16,185,129,0.35)",
  "rgba(234,179,8,0.35)",
  "rgba(239,68,68,0.35)",
  "rgba(139,92,246,0.35)",
  "rgba(14,165,233,0.35)",
];
const hoverColor = (rgba) =>
  rgba.replace(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*([0-9.]+)\)/, (_m, r, g, b) => `rgba(${r},${g},${b},0.6)`);

const hash = (s) => {
  let h = 0;
  for (let i = 0; i < (s?.length || 0); i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
};
const norm = (s) =>
  s?.toString().normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z\s-]/g, "").trim();

export default function CountryMapSelector({
  countries = [],            // [{ id, name, isoA3? }]
  selectedCountryId,
  onSelect,
  height = 460,
  maxZoom = 8,
  fitOnSelect = true,        // <— zoom/recentrage auto
}) {
  const [features, setFeatures] = useState([]);

  // Dimensions & projection (ratio 2:1)
  const width = 960, vbHeight = 480;
  const projection = useMemo(
    () => geoEqualEarth().translate([width / 2, vbHeight / 2]).scale(160),
    []
  );
  const path = useMemo(() => geoPath(projection), [projection]);

  // Refs pour la carte & le zoom
  const svgRef = useRef(null);
  const gRef = useRef(null);
  const zoomBehaviorRef = useRef(null);

  // 1) Charger le GeoJSON
  useEffect(() => {
    let mounted = true;
    fetch(GEOJSON_URL)
      .then((r) => r.json())
      .then((g) => mounted && setFeatures(g.features || []))
      .catch(console.error);
    return () => { mounted = false; };
  }, []);

  // 2) Lookups pays disponibles (ISO3 & nom)
  const byIso = useMemo(() => {
    const m = new Map();
    for (const c of countries) if (c.isoA3) m.set(c.isoA3.toUpperCase(), c);
    return m;
  }, [countries]);
  const byName = useMemo(() => {
    const m = new Map();
    for (const c of countries) m.set(norm(c.name || c.id), c);
    return m;
  }, [countries]);

  // 3) Initialiser d3-zoom
  useEffect(() => {
    if (!svgRef.current || !gRef.current) return;

    const svgSel = select(svgRef.current).on(".zoom", null);
    const behavior = zoom()
      .scaleExtent([1, maxZoom])
      .translateExtent([[0, 0], [width, vbHeight]])
      .on("zoom", (event) => {
        select(gRef.current).attr("transform", event.transform);
      });

    svgSel.call(behavior);
    // Désactive le zoom auto sur double-clic et ajoute reset
    svgSel.on("dblclick.zoom", null);
    svgSel.on("dblclick", () => {
      svgSel.transition().duration(250).call(behavior.transform, zoomIdentity);
    });

    zoomBehaviorRef.current = behavior;
    return () => { svgSel.on(".zoom", null); };
  }, [maxZoom, width, vbHeight]);

  // 4) Zoom/recentrage quand selectedCountryId change (clic carte OU recherche)
  useEffect(() => {
    if (!fitOnSelect || !selectedCountryId || !features.length || !svgRef.current || !zoomBehaviorRef.current) return;

    // Trouver la feature correspondant au pays sélectionné
    const feature = features.find((f) => {
      const p = f.properties || {};
      const iso3 = (p.ISO_A3 || p.ADM0_A3 || p.iso_a3 || p.ISO3 || p.id || "").toString().toUpperCase();
      const name = p.ADMIN || p.NAME || p.name || p.NAME_EN || p.SOVEREIGNT || "Unknown";
      const match = (iso3 && byIso.get(iso3)) || byName.get(norm(name));
      return match?.id === selectedCountryId;
    });
    if (!feature) return;

    const [[x0, y0], [x1, y1]] = path.bounds(feature);
    const dx = x1 - x0;
    const dy = y1 - y0;
    if (dx <= 0 || dy <= 0) return;

    // padding visuel ~10%
    const k = Math.max(1, Math.min(maxZoom, 0.9 * Math.min(width / dx, vbHeight / dy)));
    const x = (x0 + x1) / 2;
    const y = (y0 + y1) / 2;

    const t = zoomIdentity
      .translate(width / 2, vbHeight / 2)
      .scale(k)
      .translate(-x, -y);

    const svgSel = select(svgRef.current);
    svgSel.transition().duration(450).call(zoomBehaviorRef.current.transform, t);
  }, [selectedCountryId, features, byIso, byName, fitOnSelect, maxZoom, path, width, vbHeight]);

  return (
    <div className="rounded-2xl bg-white p-3 shadow">
      <div className="mb-2 flex items-center justify-between">
        <div className="text-sm text-gray-600">
          Zoom : molette/pinch • Pan : glisser • Double-clic : reset
        </div>
        <button
          className="rounded-lg border px-2 py-1 text-xs text-gray-700 hover:bg-gray-50"
          onClick={() => {
            const svgSel = select(svgRef.current);
            svgSel.transition().duration(200).call(zoomBehaviorRef.current.transform, zoomIdentity);
          }}
        >
          Reset
        </button>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${vbHeight}`}
        style={{ width: "100%", height, touchAction: "none" }}
        role="img"
        aria-label="Sélecteur de pays interactif"
      >
        {/* Fond uni */}
        <rect x="0" y="0" width={width} height={vbHeight} fill="#ffffff" rx="16" />

        {/* Groupe zoomable */}
        <g ref={gRef}>
          {features.map((f, i) => {
            const p = f.properties || {};
            const iso3 = (p.ISO_A3 || p.ADM0_A3 || p.iso_a3 || p.ISO3 || p.id || "").toString().toUpperCase();
            const name = p.ADMIN || p.NAME || p.name || p.NAME_EN || p.SOVEREIGNT || "Unknown";

            const match = (iso3 && byIso.get(iso3)) || byName.get(norm(name));
            const available = Boolean(match);
            const isSelected = match?.id === selectedCountryId;

            const baseFill = available
              ? PALETTE[hash(match?.id || iso3 || name) % PALETTE.length]
              : "#e5e7eb";
            const stroke = isSelected ? "#0f172a" : "#334155";
            const strokeWidth = isSelected ? 1.2 : 0.8;

            return (
              <path
                key={iso3 || i}
                d={path(f)}
                fill={baseFill}
                stroke={stroke}
                strokeWidth={strokeWidth}
                style={{
                  vectorEffect: "non-scaling-stroke",
                  shapeRendering: "geometricPrecision",
                  strokeLinejoin: "round",
                  strokeLinecap: "round",
                  transition: "fill 120ms, stroke 120ms, strokeWidth 120ms",
                  cursor: available ? "pointer" : "default",
                }}
                onMouseEnter={(e) => { if (available) e.currentTarget.setAttribute("fill", hoverColor(baseFill)); }}
                onMouseLeave={(e) => { e.currentTarget.setAttribute("fill", baseFill); }}
                onClick={() => available && onSelect?.(match.id)}
              />
            );
          })}
        </g>
      </svg>
    </div>
  );
}
