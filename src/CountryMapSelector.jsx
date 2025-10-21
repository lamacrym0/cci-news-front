// src/components/CountryMapSelector.jsx
import React, { useEffect, useMemo, useState } from "react";
import { geoEqualEarth, geoPath } from "d3-geo";

const GEOJSON_URL = "/world-countries.geo.json";

// Couleurs translucides
const PALETTE = [
  "rgba(59,130,246,0.35)",  // bleu
  "rgba(16,185,129,0.35)",  // vert
  "rgba(234,179,8,0.35)",   // jaune
  "rgba(239,68,68,0.35)",   // rouge
  "rgba(139,92,246,0.35)",  // violet
  "rgba(14,165,233,0.35)",  // cyan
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
  height = 420,
}) {
  const [features, setFeatures] = useState([]);

  // 1) Charger le GeoJSON (nom + ISO_A3 inclus)
  useEffect(() => {
    let mounted = true;
    fetch(GEOJSON_URL)
      .then((r) => r.json())
      .then((g) => mounted && setFeatures(g.features || []))
      .catch(console.error);
    return () => { mounted = false; };
  }, []);

  // 2) Lookup des pays disponibles (par isoA3 et par nom)
  const byIso = useMemo(() => {
    const m = new Map();
    for (const c of countries) {
      if (c.isoA3) m.set(c.isoA3.toUpperCase(), c);
    }
    return m;
  }, [countries]);

  const byName = useMemo(() => {
    const m = new Map();
    for (const c of countries) m.set(norm(c.name || c.id), c);
    return m;
  }, [countries]);

  // 3) Projection + path (viewBox fixe → responsive via width:100%)
  const width = 960, vbHeight = 480; // ratio 2:1 propre
  const projection = useMemo(
    () => geoEqualEarth().fitSize([width, vbHeight], { type: "FeatureCollection", features }),
    [features]
  );
  const path = useMemo(() => geoPath(projection), [projection]);

  return (
    <div className="rounded-2xl bg-white p-3 shadow">
      <div className="mb-2 text-sm text-gray-600">Clique un pays coloré pour afficher ses stats</div>

      <svg
        viewBox={`0 0 ${width} ${vbHeight}`}
        style={{ width: "100%", height }}
        role="img"
        aria-label="Sélecteur de pays"
      >
        {/* Fond uni */}
        <rect x="0" y="0" width={width} height={vbHeight} fill="#f8fafc" rx="16" />

        {/* Pays */}
        {features.map((f, i) => {
          const props = f.properties || {};
          const iso3 =
            (props.ISO_A3 || props.ADM0_A3 || props.iso_a3 || props.ISO3 || props.id || "").toString().toUpperCase();
          const name =
            props.ADMIN || props.NAME || props.name || props.NAME_EN || props.SOVEREIGNT || "Unknown";

          const match =
            (iso3 && byIso.get(iso3)) ||
            byName.get(norm(name));

          const available = Boolean(match);
          const isSelected = match?.id === selectedCountryId;

          const baseFill = available
            ? PALETTE[hash(match?.id || iso3 || name) % PALETTE.length]
            : "#e5e7eb"; // gris pour non-disponibles
          const stroke = isSelected ? "#0f172a" : "#334155";
          const strokeWidth = isSelected ? 1.4 : 0.6;

          return (
            <path
              key={iso3 || i}
              d={path(f)}
              fill={baseFill}
              stroke={stroke}
              strokeWidth={strokeWidth}
              style={{ transition: "fill 120ms, stroke 120ms, stroke-width 120ms", cursor: available ? "pointer" : "default" }}
              onMouseEnter={(e) => { if (available) e.currentTarget.setAttribute("fill", hoverColor(baseFill)); }}
              onMouseLeave={(e) => { e.currentTarget.setAttribute("fill", baseFill); }}
              onClick={() => available && onSelect?.(match.id)}
            >
            </path>
          );
        })}
      </svg>
    </div>
  );
}
