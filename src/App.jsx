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
const RECORDS_COLLECTION = "records";
const RELATION_FIELD = "countryId"; // ou "countryRef"
const VALUE_FIELD = "value";
const TS_FIELD = "dateTime";

/** Utils */
const formatDate = (d) =>
  new Intl.DateTimeFormat(undefined, {
    year: "2-digit",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);

export default function CCIDashboard() {
  // 🔵 pays pour l'UI (carte + recherche)
  const [uiCountry, setUiCountry] = useState("");

  // 🟢 pays actif pour la data (mis à jour après la fin de l'anim carte)
  const [activeCountry, setActiveCountry] = useState("");

  const [countries, setCountries] = useState([]); // [{id,name,isoA3?}]
  const [records, setRecords] = useState([]);     // [{id,value,ts:Date}]
  const [loadingCountries, setLoadingCountries] = useState(true);
  const [loadingRecords, setLoadingRecords] = useState(false);

  const activeCountryName = useMemo(
    () => countries.find((c) => c.id === activeCountry)?.name || activeCountry,
    [countries, activeCountry]
  );

  /** Charger la liste des pays (une fois) */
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

  /** Records du pays ACTIF (après anim carte) */
  useEffect(() => {
    if (!activeCountry) return;
    let unsubscribe;
    (async () => {
      setLoadingRecords(true);

      let qRef;
      if (RELATION_FIELD === "countryRef") {
        const cRef = doc(db, `${COUNTRIES_COLLECTION}/${activeCountry}`);
        qRef = query(collection(db, RECORDS_COLLECTION), where(RELATION_FIELD, "==", cRef));
      } else {
        qRef = query(collection(db, RECORDS_COLLECTION), where(RELATION_FIELD, "==", activeCountry));
      }

      unsubscribe = onSnapshot(qRef, (snap) => {
        const rows = snap.docs.map((d) => {
          const data = d.data() || {};
          const value = Number(data?.[VALUE_FIELD]);
          const tsRaw = data?.[TS_FIELD];
          const ts = tsRaw?.toDate ? tsRaw.toDate() : tsRaw ? new Date(tsRaw) : null;
          return { id: d.id, value, ts };
        });

        const clean = rows.filter(
          (r) => Number.isFinite(r.value) && r.ts instanceof Date && !isNaN(r.ts)
        );
        clean.sort((a, b) => a.ts - b.ts);

        startTransition(() => setRecords(clean));
        setLoadingRecords(false);
      });
    })();
    return () => unsubscribe && unsubscribe();
  }, [activeCountry]);

  /** Stats */
  const stats = useMemo(() => {
    if (!records.length) return null;
    const values = records.map((r) => r.value);
    const latest = records[records.length - 1];
    const min = Math.min(...values);
    const max = Math.max(...values);
    const avg = values.reduce((a, b) => a + b, 0) / values.length;
    return { latest, min, max, avg };
  }, [records]);

  /** Data chart */
  const chartData = useMemo(
    () => records.map((r) => ({ time: r.ts, label: formatDate(r.ts), cci: r.value })),
    [records]
  );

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
            onSelect={setUiCountry}          // change l’UI (pas la data)
            loading={loadingCountries}
          />
        </header>

        {/* Carte : onFitEnd active la data */}
        <section className="mb-6">
          <CountryMapSelector
            countries={countries}
            selectedCountryId={uiCountry}
            onSelect={setUiCountry}          // clic carte -> UI
            onFitEnd={(id) => setActiveCountry(id || "")} // après anim -> data
            animationDuration={700}
          />
        </section>

        {/* Stats */}
        <section className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl bg-white p-4 shadow">
            <div className="text-xs text-gray-500">Dernière valeur</div>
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

        {/* Graphique */}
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
                <YAxis />
                <Tooltip
                  formatter={(v) => (typeof v === "number" ? v.toFixed(2) : v)}
                  labelFormatter={(l) => `Date: ${l}`}
                />
                <Line type="monotone" dataKey="cci" dot={false} strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Tableau */}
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
