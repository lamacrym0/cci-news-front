import React, { useEffect, useMemo, useRef, useState } from "react";

const normalize = (s) =>
  s
    ?.toString()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();

export default function CountrySearch({
  countries = [],            // [{ id, name, isoA3? }]
  selectedCountryId,         // id actuel
  onSelect,                  // (id) => void
  loading = false,
  placeholder = "Rechercher un pays…",
  className = "",
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const containerRef = useRef(null);

  // Fermer si clic en dehors
  useEffect(() => {
    const onOutside = (e) => {
      if (!containerRef.current) return;
      if (!containerRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", onOutside);
    return () => document.removeEventListener("pointerdown", onOutside);
  }, []);

  // Fermer si le focus sort du composant
  const handleBlur = (e) => {
    const next = e.relatedTarget;
    if (!containerRef.current?.contains(next)) setOpen(false);
  };

  // Répercuter le pays sélectionné (carte → input)
  useEffect(() => {
    const c = countries.find((x) => x.id === selectedCountryId);
    if (c) setQuery(c.name ?? c.id);
  }, [selectedCountryId, countries]);

  const filtered = useMemo(() => {
    const q = normalize(query);
    if (!q) return countries.slice(0, 10);
    return countries
      .filter((c) => {
        const byName = normalize(c.name ?? c.id).includes(q);
        const byIso = c.isoA3?.toString().toLowerCase().includes(q);
        return byName || byIso;
      })
      .slice(0, 10);
  }, [countries, query]);

  const choose = (c) => {
    setQuery(c.name ?? c.id);
    setOpen(false);
    setActive(0);
    onSelect?.(c.id);
  };

  return (
    <div
      ref={containerRef}
      className={`relative ${className}`}
      onBlur={handleBlur}
    >
      <div className="flex items-center gap-2">
        <div className="relative w-72">
          <input
            type="text"
            value={query}
            disabled={loading || countries.length === 0}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
              setActive(0);
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={(e) => {
              if (!open) return;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((i) => Math.min(i + 1, Math.max(filtered.length - 1, 0)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((i) => Math.max(i - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                const pick = filtered[active] || filtered[0];
                if (pick) choose(pick);
              } else if (e.key === "Escape") {
                setOpen(false);
              }
            }}
            placeholder={placeholder}
            className="w-full rounded-xl border border-gray-300 bg-white px-3 py-2 pl-9 text-sm shadow-sm outline-none focus:border-gray-400"
          />
          {/* icône loupe */}
          <svg
            className="pointer-events-none absolute left-2 top-2.5 h-4 w-4 text-gray-400"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <circle cx="11" cy="11" r="7"></circle>
            <line x1="20" y1="20" x2="16.65" y2="16.65"></line>
          </svg>
          {/* bouton clear */}
          {query && (
            <button
              type="button"
              aria-label="Effacer"
              className="absolute right-2 top-2.5 rounded px-1 text-gray-400 hover:text-gray-600"
              onClick={() => {
                setQuery("");
                setOpen(true);
                setActive(0);
              }}
            >
              ×
            </button>
          )}
        </div>
      </div>

      {open && (
        <div
          className="absolute z-20 mt-1 w-72 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-lg"
          onMouseDown={(e) => e.preventDefault()} // évite le blur avant le click
        >
          {loading && (
            <div className="px-3 py-2 text-sm text-gray-500">Chargement…</div>
          )}
          {!loading && filtered.length === 0 && (
            <div className="px-3 py-2 text-sm text-gray-500">Aucun résultat</div>
          )}
          {!loading &&
            filtered.map((c, i) => (
              <button
                key={c.id}
                className={`block w-full cursor-pointer px-3 py-2 text-left text-sm ${
                  i === active ? "bg-gray-100" : ""
                }`}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(c)}
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium">{c.name ?? c.id}</span>
                  {c.isoA3 && (
                    <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-600">
                      {c.isoA3}
                    </span>
                  )}
                </div>
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
