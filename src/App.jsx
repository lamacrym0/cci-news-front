import React, { useEffect, useMemo, useState, startTransition } from "react";
import {
  collection,
  query,
  where,
  onSnapshot,
  doc,
  getFirestore,
} from "firebase/firestore";
import { initializeApp } from "firebase/app";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";
import CountryMapSelector from "./components/CountryMapSelector";
import CountrySearch from "./components/CountrySearch";

/** Firebase */
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: "cci-news-16390.firebaseapp.com",
  projectId: "cci-news-16390",
};
const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

/** Schéma */
const COUNTRIES_COLLECTION = "countries";
const RECORDS_COLLECTION   = "records";
const REALCCI_COLLECTION   = "realCCI";
const RELATION_FIELD = "countryId";
const VALUE_FIELD = "value";
const TS_FIELD = "dateTime";

/** Utils (stats/cartes -> date & heure) */
const formatDate = (d) =>
  new Intl.DateTimeFormat(undefined, {
    year: "2-digit",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);

/** Utils (axe X du graphe -> date seule) */
const formatDateAxis = (d) =>
  new Intl.DateTimeFormat(undefined, {
    year: "2-digit",
    month: "2-digit",
    day: "2-digit",
  }).format(d);

export default function CCIDashboard() {
  const [uiCountry, setUiCountry] = useState("");
  const [activeCountry, setActiveCountry] = useState("");

  const [countries, setCountries] = useState([]);
  const [records, setRecords] = useState([]);         // série calculée
  const [realRecords, setRealRecords] = useState([]); // série réelle (realCCI)
  const [loadingCountries, setLoadingCountries] = useState(true);
  const [loadingRecords, setLoadingRecords] = useState(false);

  const activeCountryName = useMemo(
    () => countries.find((c) => c.id === activeCountry)?.name || activeCountry,
    [countries, activeCountry]
  );

  /** Pays (une fois) */
  useEffect(() => {
    let unsubscribe;
    (async () => {
      setLoadingCountries(true);
      const qCountries = query(collection(db, COUNTRIES_COLLECTION));
      unsubscribe = onSnapshot(qCountries, (snap) => {
        const list = snap.docs.map((d) => {
          const data = d.data() || {};
          return {
            id: d.id,
            name: data.name ?? data.label ?? data.code ?? d.id,
            isoA3: data.isoA3 ?? data.codeA3,
          };
        });
        list.sort((a, b) => a.name.localeCompare(b.name));
        setCountries(list);
        setLoadingCountries(false);
        if (!uiCountry && list.length) setUiCountry(list[0].id);
      });
    })();
    return () => unsubscribe && unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Série 1: records */
  useEffect(() => {
    if (!activeCountry) return;
    let unsubscribe;
    (async () => {
      setLoadingRecords(true);
      const qRef =
        RELATION_FIELD === "countryRef"
          ? query(
              collection(db, RECORDS_COLLECTION),
              where(RELATION_FIELD, "==", doc(db, `${COUNTRIES_COLLECTION}/${activeCountry}`))
            )
          : query(collection(db, RECORDS_COLLECTION), where(RELATION_FIELD, "==", activeCountry));

      unsubscribe = onSnapshot(qRef, (snap) => {
        const rows = snap.docs.map((d) => {
          const data = d.data() || {};
          const value = Number(data?.[VALUE_FIELD]);
          const tsRaw = data?.[TS_FIELD];
          const ts = tsRaw?.toDate ? tsRaw.toDate() : tsRaw ? new Date(tsRaw) : null;
          return { id: d.id, value, ts };
        });
        const clean = rows.filter((r) => Number.isFinite(r.value) && r.ts instanceof Date && !isNaN(r.ts));
        clean.sort((a, b) => a.ts - b.ts);
        startTransition(() => setRecords(clean));
        setLoadingRecords(false);
      });
    })();
    return () => unsubscribe && unsubscribe();
  }, [activeCountry]);

  /** Série 2: realCCI */
  useEffect(() => {
    if (!activeCountry) return;
    let unsubscribe;
    (async () => {
      const qRef =
        RELATION_FIELD === "countryRef"
          ? query(
              collection(db, REALCCI_COLLECTION),
              where(RELATION_FIELD, "==", doc(db, `${COUNTRIES_COLLECTION}/${activeCountry}`))
            )
          : query(collection(db, REALCCI_COLLECTION), where(RELATION_FIELD, "==", activeCountry));

      unsubscribe = onSnapshot(qRef, (snap) => {
        const rows = snap.docs.map((d) => {
          const data = d.data() || {};
          const value = Number(data?.[VALUE_FIELD]);
          const tsRaw = data?.[TS_FIELD];
          const ts = tsRaw?.toDate ? tsRaw.toDate() : tsRaw ? new Date(tsRaw) : null;
          return { id: d.id, value, ts };
        });
        const clean = rows.filter((r) => Number.isFinite(r.value) && r.ts instanceof Date && !isNaN(r.ts));
        clean.sort((a, b) => a.ts - b.ts);
        startTransition(() => setRealRecords(clean));
      });
    })();
    return () => unsubscribe && unsubscribe();
  }, [activeCountry]);

  /** Stats (records) */
  const stats = useMemo(() => {
    if (!records.length) return null;
    const values = records.map((r) => r.value);
    const latest = records[records.length - 1];
    const min = Math.min(...values);
    const max = Math.max(...values);
    const avg = values.reduce((a, b) => a + b, 0) / values.length;
    return { latest, min, max, avg };
  }, [records]);

  /** Stats (realCCI) */
  const statsReal = useMemo(() => {
    if (!realRecords.length) return null;
    const values = realRecords.map((r) => r.value);
    const latest = realRecords[realRecords.length - 1];
    const min = Math.min(...values);
    const max = Math.max(...values);
    const avg = values.reduce((a, b) => a + b, 0) / values.length;
    return { latest, min, max, avg };
  }, [realRecords]);

  /** Domaine Y basé sur les deux séries */
  const yDomain = useMemo(() => {
    const values = [...records, ...realRecords].map((r) => r.value).filter(Number.isFinite);
    if (!values.length) return ["auto", "auto"];
    const min = Math.min(...values);
    const max = Math.max(...values);
    const range = max - min;
    const pad = range === 0 ? Math.max(1, Math.abs(max) * 0.05) : range * 0.05;
    return [min - pad, max + pad];
  }, [records, realRecords]);

  /** Fusion pour le graphe (label = date seule) */
  const chartData = useMemo(() => {
    const byTime = new Map();
    const put = (r, key) => {
      const t = r.ts.getTime();
      if (!byTime.has(t)) {
        byTime.set(t, {
          time: r.ts,
          label: formatDateAxis(r.ts), // <-- date sans heure pour l’axe X
        });
      }
      byTime.get(t)[key] = r.value;
    };
    records.forEach((r) => put(r, "cciRecords"));
    realRecords.forEach((r) => put(r, "cciReal"));
    return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  }, [records, realRecords]);

  return (
    <div className="min-h-screen bg-gray-50 p-6">
      <div className="mx-auto max-w-6xl">
        {/* Header + recherche */}
        <header className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Dashboard CCI</h1>
            <p className="text-sm text-gray-600">Évolution par pays</p>
          </div>

          <CountrySearch
            countries={countries}
            selectedCountryId={uiCountry}
            onSelect={setUiCountry}
            loading={loadingCountries}
          />
        </header>

        {/* Carte */}
        <section className="mb-6">
          <CountryMapSelector
            countries={countries}
            selectedCountryId={uiCountry}
            onSelect={setUiCountry}
            onFitEnd={(id) => setActiveCountry(id || "")}
            animationDuration={700}
          />
        </section>

        <div>
          <h3 className="mb-1 text-2xl font-bold tracking-tight">CCI calculé</h3>
        </div>
        {/* Stats (calculées) */}
        <section className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl bg-white p-4 shadow">
            <div className="text-xs text-gray-500">Dernière valeur (calculée)</div>
            <div className="mt-1 text-2xl font-semibold">
              {stats?.latest ? stats.latest.value.toFixed(2) : "—"}
            </div>
            <div className="text-xs text-gray-400">
              {stats?.latest ? formatDate(stats.latest.ts) : ""}
            </div>
          </div>
          <div className="rounded-2xl bg-white p-4 shadow">
            <div className="text-xs text-gray-500">Moyenne</div>
            <div className="mt-1 text-2xl font-semibold">{stats ? stats.avg.toFixed(2) : "—"}</div>
          </div>
          <div className="rounded-2xl bg-white p-4 shadow">
            <div className="text-xs text-gray-500">Min</div>
            <div className="mt-1 text-2xl font-semibold">{stats ? stats.min.toFixed(2) : "—"}</div>
          </div>
          <div className="rounded-2xl bg-white p-4 shadow">
            <div className="text-xs text-gray-500">Max</div>
            <div className="mt-1 text-2xl font-semibold">{stats ? stats.max.toFixed(2) : "—"}</div>
          </div>
        </section>

        <div>
          <h3 className="mb-1 text-2xl font-bold tracking-tight">CCI officiel</h3>
        </div>
        {/* Stats (réelles) */}
        <section className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl bg-white p-4 shadow">
            <div className="text-xs text-gray-500">Dernière valeur (réelle)</div>
            <div className="mt-1 text-2xl font-semibold">
              {statsReal?.latest ? statsReal.latest.value.toFixed(2) : "—"}
            </div>
            <div className="text-xs text-gray-400">
              {statsReal?.latest ? formatDate(statsReal.latest.ts) : ""}
            </div>
          </div>
          <div className="rounded-2xl bg-white p-4 shadow">
            <div className="text-xs text-gray-500">Moyenne (réelle)</div>
            <div className="mt-1 text-2xl font-semibold">
              {statsReal ? statsReal.avg.toFixed(2) : "—"}
            </div>
          </div>
          <div className="rounded-2xl bg-white p-4 shadow">
            <div className="text-xs text-gray-500">Min (réel)</div>
            <div className="mt-1 text-2xl font-semibold">
              {statsReal ? statsReal.min.toFixed(2) : "—"}
            </div>
          </div>
          <div className="rounded-2xl bg-white p-4 shadow">
            <div className="text-xs text-gray-500">Max (réel)</div>
            <div className="mt-1 text-2xl font-semibold">
              {statsReal ? statsReal.max.toFixed(2) : "—"}
            </div>
          </div>
        </section>

        {/* Graphique 2 lignes (axe X = date seule) */}
        <section className="mb-6 rounded-2xl bg-white p-4 shadow">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-semibold">Évolution CCI – {activeCountryName || "…"}</h2>
            {loadingRecords && <span className="text-xs text-gray-500">Chargement…</span>}
          </div>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 10, right: 20, bottom: 10, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="label" minTickGap={24} />
                <YAxis
                  domain={yDomain}
                  tickCount={6}
                  allowDecimals
                  tickFormatter={(v) => (Number.isFinite(v) ? v.toFixed(2) : v)}
                />
                <Tooltip
                  formatter={(v, name) =>
                    typeof v === "number" ? [v.toFixed(2), name] : [v, name]
                  }
                  labelFormatter={(l) => `Date: ${l}`} // l = date seule
                />
                <Legend />
                <Line
                  type="monotone"
                  dataKey="cciRecords"
                  name="CCI calculé"
                  dot={false}
                  strokeWidth={2}
                />
                <Line
                  type="monotone"
                  dataKey="cciReal"
                  name="CCI officiel"
                  dot={false}
                  strokeWidth={2}
                  strokeDasharray="4 2"
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Tableau (records) */}
        <section className="rounded-2xl bg-white p-4 shadow">
          <h2 className="mb-3 text-lg font-semibold">Derniers enregistrements</h2>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b text-left text-gray-500">
                  <th className="py-2 pr-4">Date</th>
                  <th className="py-2 pr-4">CCI</th>
                </tr>
              </thead>
              <tbody>
                {records
                  .slice()
                  .sort((a, b) => b.ts - a.ts)
                  .slice(0, 50)
                  .map((r) => (
                    <tr key={r.id} className="border-b last:border-0">
                      <td className="py-2 pr-4">{formatDate(r.ts)}</td>
                      <td className="py-2 pr-4 font-medium">{r.value}</td>
                    </tr>
                  ))}
                {!records.length && (
                  <tr>
                    <td className="py-6 text-center text-gray-500" colSpan={2}>
                      Aucune donnée pour ce pays.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
