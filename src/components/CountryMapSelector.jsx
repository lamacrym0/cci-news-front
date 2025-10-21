import React, { useEffect, useMemo, useRef, useState } from "react";
import { geoEqualEarth, geoPath } from "d3-geo";
import { zoom, zoomIdentity } from "d3-zoom";
import { select } from "d3-selection";

const GEOJSON_URL = "/world-countries-50m.geo.json";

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

const hash = (s) => { let h = 0; for (let i = 0; i < (s?.length || 0); i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };
const norm = (s) => s?.toString().normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z\s-]/g, "").trim();

export default function CountryMapSelector({
  countries = [],            // [{ id, name, isoA3? }]
  selectedCountryId,
  onSelect,
  onFitEnd,                  // appelé fin d’anim (ex: activer la data)
  height = 460,
  maxZoom = 8,
  fitOnSelect = true,
  animationDuration = 700,   // plus lent & fluide
}) {
  const [features, setFeatures] = useState([]);
  const [isPanning, setIsPanning] = useState(false);

  // Dimensions & projection
  const width = 960, vbHeight = 480;
  const projection = useMemo(
    () => geoEqualEarth().translate([width / 2, vbHeight / 2]).scale(160),
    []
  );
  const path = useMemo(() => geoPath(projection), [projection]);

  // Refs
  const svgRef = useRef(null);
  const gRef = useRef(null);
  const zoomBehaviorRef = useRef(null);
  const currentTransformRef = useRef(zoomIdentity);
  const suppressNextFitRef = useRef(false); // évite double anim (clic -> state -> effect)

  // Charger GeoJSON
  useEffect(() => {
    let mounted = true;
    fetch(GEOJSON_URL)
      .then((r) => r.json())
      .then((g) => mounted && setFeatures(g.features || []))
      .catch(console.error);
    return () => { mounted = false; };
  }, []);

  // Lookups pays dispo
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

  // Init d3-zoom (drag pour panner + molette/pinch pour zoom)
  useEffect(() => {
    if (!svgRef.current || !gRef.current) return;

    const svgSel = select(svgRef.current).on(".zoom", null);
    const gSel = select(gRef.current);

    const behavior = zoom()
      .scaleExtent([1, maxZoom])
      .translateExtent([[0, 0], [width, vbHeight]])
      .clickDistance(4)              // tolérance : les petits mouvements restent des clics
      .filter((event) => {
        // Autoriser : molette, touch, mousedown (drag pour panner)
        return event.type === "wheel" || event.type === "touchstart" || event.type === "mousedown";
      })
      .on("start", () => {
        setIsPanning(true);
        // boost perf pendant le pan
        gSel.style("will-change", "transform").attr("shape-rendering", "optimizeSpeed");
      })
      .on("zoom", (event) => {
        currentTransformRef.current = event.transform;
        gSel.attr("transform", event.transform);
      })
      .on("end", () => {
        setIsPanning(false);
        gSel.style("will-change", null).attr("shape-rendering", "geometricPrecision");
      });

    svgSel.call(behavior);

    // Reset au double-clic
    svgSel.on("dblclick.zoom", null);
    svgSel.on("dblclick", () => {
      svgSel.interrupt().transition().duration(320).call(behavior.transform, zoomIdentity);
      onFitEnd?.(null);
    });

    zoomBehaviorRef.current = behavior;
    return () => { svgSel.on(".zoom", null); };
  }, [maxZoom, width, vbHeight, onFitEnd]);

  // Fit helper (zoom/recentrage animé)
  const fitTo = (feature, countryIdForCallback) => {
    if (!feature || !svgRef.current || !zoomBehaviorRef.current) return;

    const [[x0, y0], [x1, y1]] = path.bounds(feature);
    const dx = x1 - x0, dy = y1 - y0;
    if (dx <= 0 || dy <= 0) return;

    const padding = 0.9;
    const k = Math.max(1, Math.min(maxZoom, padding * Math.min(width / dx, vbHeight / dy)));
    const x = (x0 + x1) / 2;
    const y = (y0 + y1) / 2;

    const target = zoomIdentity.translate(width / 2, vbHeight / 2).scale(k).translate(-x, -y);

    // si déjà très proche, éviter anim inutile
    const cur = currentTransformRef.current;
    const near =
      Math.abs(cur.k - target.k) < 0.01 &&
      Math.hypot(cur.x - target.x, cur.y - target.y) < 2;
    if (near) {
      onFitEnd?.(countryIdForCallback ?? null);
      return;
    }

    const svgSel = select(svgRef.current);
    svgSel.interrupt();
    requestAnimationFrame(() => {
      svgSel
        .transition()
        .duration(animationDuration)
        .call(zoomBehaviorRef.current.transform, target)
        .on("end", () => onFitEnd?.(countryIdForCallback ?? null));
    });
  };

  // Fit quand selectedCountryId change (barre de recherche etc.)
  useEffect(() => {
    if (!fitOnSelect || !selectedCountryId || !features.length) return;

    if (suppressNextFitRef.current) { // clic a déjà lancé fit
      suppressNextFitRef.current = false;
      return;
    }

    const feature = features.find((f) => {
      const p = f.properties || {};
      const iso3 = (p.ISO_A3 || p.ADM0_A3 || p.iso_a3 || p.ISO3 || p.id || "").toString().toUpperCase();
      const name = p.ADMIN || p.NAME || p.name || p.NAME_EN || p.SOVEREIGNT || "Unknown";
      const match = (iso3 && byIso.get(iso3)) || byName.get(norm(name));
      return match?.id === selectedCountryId;
    });
    if (!feature) return;

    fitTo(feature, selectedCountryId);
  }, [selectedCountryId, features, byIso, byName, fitOnSelect, animationDuration]);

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
            svgSel.interrupt().transition().duration(280).call(zoomBehaviorRef.current.transform, zoomIdentity);
            onFitEnd?.(null);
          }}
        >
          Reset
        </button>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${vbHeight}`}
        style={{ width: "100%", height, touchAction: "none", cursor: isPanning ? "grabbing" : "grab" }}
        role="img"
        aria-label="Sélecteur de pays interactif"
      >
        {/* Fond uni (sert aussi de surface de pan si on attrape le “vide”) */}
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
            const strokeWidth = isSelected ? 1.1 : 0.8;

            // clé unique (évite -99 dupliqué)
            const uniqueKey = (iso3 && iso3 !== "-99") ? iso3 : `${name}-${i}`;

            return (
              <path
                key={uniqueKey}
                d={path(f)}
                fill={baseFill}
                stroke={stroke}
                strokeWidth={strokeWidth}
                style={{
                  vectorEffect: "non-scaling-stroke",
                  shapeRendering: "geometricPrecision",
                  strokeLinejoin: "round",
                  strokeLinecap: "round",
                  transition: "fill 120ms, stroke 120ms",
                  cursor: available ? "pointer" : "default",
                }}
                onMouseEnter={(e) => { if (available) e.currentTarget.setAttribute("fill", hoverColor(baseFill)); }}
                onMouseLeave={(e) => { e.currentTarget.setAttribute("fill", baseFill); }}
                onClick={() => {
                  if (!available) return;
                  suppressNextFitRef.current = true; // évite 2e anim due au setState
                  onSelect?.(match.id);             // met à jour l’UI
                  fitTo(f, match.id);               // et zoom maintenant
                }}
              />
            );
          })}
        </g>
      </svg>
    </div>
  );
}
