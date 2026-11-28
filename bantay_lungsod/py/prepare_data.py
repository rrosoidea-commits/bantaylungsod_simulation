"""
prepare_data.py - Turn the worldwide COVID-19 datasets into the small data file the game loads.

Inputs (data/):
  time_series_covid19_confirmed_global.csv   Johns Hopkins CSSE cumulative confirmed cases (daily, every country)
  time_series_covid19_deaths_global.csv      Johns Hopkins CSSE cumulative deaths (daily, every country)
  covid_worldwide_daily_compact.csv          Our World in Data (trimmed): people vaccinated, population
  owid_full.csv                              full Our World in Data file: age profile, life expectancy, hospital beds,
                                             stringency index, people fully vaccinated

Outputs:
  app/data.js       window.DATA = {regions: {...}, order: [...]}: one entry per region (World, six continents, countries)
  data/daily/<code>.csv  the cleaned daily series of every region, for the report

Regions: the World total, the six continents and every country with at least MIN_POP people. Cases and deaths come
from Johns Hopkins (daily). The World row is the sum of every country; a continent row is the sum of its countries.
Our World in Data reports cases weekly, so it is used only for population, vaccination, age and stringency.

Preprocessing (the same for every region, shown on the Historical replay screen):
  1. cumulative counts -> daily new counts (difference)
  2. negative corrections clipped to zero
  3. 7-day centred average to remove weekend reporting dips
  4. vaccination gaps filled forward

Wave windows: for the Philippines the three hand-checked windows are kept. For every other region each wave is found
automatically inside its variant's period (Original: Mar 2020 to Feb 2021, Delta: Apr to Nov 2021, Omicron: Dec 2021 to
Apr 2022): the highest point of the 7-day average, widened on both sides until the curve falls to a quarter of the peak,
at least 60 and at most 150 days long.

Age profile: Our World in Data gives the median age, life expectancy and the share aged 65 or over, not the four age
groups the model uses (0-17, 18-39, 40-59, 60+). They are estimated with a stable-population model (Coale): people of
age a are in proportion to exp(-r a) l(a), where l(a) is a Gompertz survival curve set to the region's life expectancy
and r is chosen so the median age matches. The 65+ part is then set to the reported share and the rest rescaled.

Run:  python py/prepare_data.py
"""
import json, os
import numpy as np
import pandas as pd

D = "data"
MIN_POP = 1_000_000
INCUBATION, INFECTIOUS = 5.0, 7.0
PH_WAVES = [  # key, label, variant, first day, last day (hand-checked for the Philippines)
    ("first", "First wave", "Original strain", "2020-06-15", "2020-10-31"),
    ("delta", "Delta wave", "Delta", "2021-07-11", "2021-11-07"),
    ("omicron", "Omicron wave", "Omicron", "2021-12-20", "2022-03-15"),
]
ERAS = [("first", "First wave", "Original strain", "2020-03-01", "2021-02-28"),
        ("delta", "Delta wave", "Delta", "2021-04-01", "2021-11-30"),
        ("omicron", "Omicron wave", "Omicron", "2021-12-01", "2022-04-30")]
JHU_NAMES = {"Burma": "Myanmar", "Cabo Verde": "Cape Verde", "Congo (Brazzaville)": "Congo", "Congo (Kinshasa)": "Democratic Republic of Congo",
             "Korea, South": "South Korea", "Korea, North": "North Korea", "Micronesia": "Micronesia (country)", "Taiwan*": "Taiwan",
             "Timor-Leste": "East Timor", "US": "United States", "West Bank and Gaza": "Palestine"}
CONTINENTS = {"Africa": "OWID_AFR", "Asia": "OWID_ASI", "Europe": "OWID_EUR", "North America": "OWID_NAM", "Oceania": "OWID_OCE", "South America": "OWID_SAM"}


def jhu(path):
    df = pd.read_csv(os.path.join(D, path)).drop(columns=["Province/State", "Lat", "Long"])
    df["Country/Region"] = df["Country/Region"].replace(JHU_NAMES)
    g = df.groupby("Country/Region").sum().T
    g.index = pd.to_datetime(g.index, format="%m/%d/%y")
    return g.astype(float)


def daily(cum):
    d = cum.diff().fillna(cum.iloc[0])
    return d.clip(lower=0), int((d < 0).sum())


C, Dd = jhu("time_series_covid19_confirmed_global.csv"), jhu("time_series_covid19_deaths_global.csv")
idx = C.index
ow = pd.read_csv(os.path.join(D, "covid_worldwide_daily_compact.csv"), low_memory=False)
ow["date"] = pd.to_datetime(ow.date)
cols = ["iso_code", "continent", "location", "date", "median_age", "aged_65_older", "aged_70_older", "life_expectancy",
        "hospital_beds_per_thousand", "population_density", "stringency_index", "people_fully_vaccinated", "population"]
fu = pd.read_csv(os.path.join(D, "owid_full.csv"), usecols=cols, low_memory=False)
fu["date"] = pd.to_datetime(fu.date)
loc2iso = fu.dropna(subset=["iso_code"]).groupby("location").iso_code.first().to_dict()
loc2cont = fu.dropna(subset=["continent"]).groupby("location").continent.first().to_dict()


def gompertz(e0, B=0.085):
    ages = np.arange(101)
    lo, hi = 1e-7, 0.05
    for _ in range(80):
        A = (lo * hi) ** .5
        l = np.exp(-(A / B) * (np.exp(B * ages) - 1))
        if l.sum() - 0.5 > e0: lo = A
        else: hi = A
    return l


def age_shares(median, e0, p65):
    l, ages = gompertz(e0), np.arange(101)
    lo, hi = -0.04, 0.09
    for _ in range(80):
        r = (lo + hi) / 2; f = np.exp(-r * ages) * l; f /= f.sum()
        if np.searchsorted(np.cumsum(f), .5) > median: lo = r
        else: hi = r
    f = np.exp(-r * ages) * l; f /= f.sum()
    if p65 is not None and not np.isnan(p65):
        young = f[:65].sum(); f[65:] *= (p65 / 100) / f[65:].sum(); f[:65] *= (1 - p65 / 100) / young
    s = [f[:18].sum(), f[18:40].sum(), f[40:60].sum(), f[60:].sum()]
    return [round(float(x), 4) for x in s]


def growth_R(series):
    s = series[: series.idxmax()]
    hi = 0.75 * series.max(); lo = 0.15 * series.max()
    seg = s[(s >= lo) & (s <= hi)]
    start = seg.index[0] if len(seg) else s.index[0]
    seg = s[start:][lambda x: x <= hi]
    if len(seg) < 7: seg = s.iloc[-21:]
    if len(seg) < 3: return 1.0, 0.0, len(seg)
    t = np.arange(len(seg)); r = np.polyfit(t, np.log(seg.values.clip(min=1)), 1)[0]
    return float((1 + r * INCUBATION) * (1 + r * INFECTIOUS)), float(r), len(seg)


def best_lag(c, d, max_lag=45):
    if c.std() == 0 or d.std() == 0: return 0.0, 0
    c, d = (c - c.mean()) / c.std(), (d - d.mean()) / d.std()
    out = [(float(np.corrcoef(c.values[: len(c) - k], d.values[k:])[0, 1]), k) for k in range(0, max_lag + 1)]
    out = [o for o in out if not np.isnan(o[0])]
    return max(out) if out else (0.0, 0)


def find_window(c7, a, b):
    s = c7[a:b]
    if s.max() <= 0: return a, (pd.Timestamp(a) + pd.Timedelta(days=89)).strftime("%Y-%m-%d")
    p = s.idxmax(); thr = 0.25 * s.max()
    i0 = p
    while i0 > pd.Timestamp(a) and c7[i0] > thr: i0 -= pd.Timedelta(days=1)
    i1 = p
    while i1 < pd.Timestamp(b) and c7[i1] > thr: i1 += pd.Timedelta(days=1)
    while (i1 - i0).days + 1 < 60:
        if i0 > pd.Timestamp(a) - pd.Timedelta(days=30): i0 -= pd.Timedelta(days=1)
        if (i1 - i0).days + 1 < 60: i1 += pd.Timedelta(days=1)
    while (i1 - i0).days + 1 > 150:
        if (p - i0).days > (i1 - p).days: i0 += pd.Timedelta(days=1)
        else: i1 -= pd.Timedelta(days=1)
    return i0.strftime("%Y-%m-%d"), i1.strftime("%Y-%m-%d")


def r1(x, nd=1): return None if x is None or (isinstance(x, float) and np.isnan(x)) else round(float(x), nd)
def sig(x): x = float(x); return 0 if x <= 0 else float(f"{x:.3g}")


def build(name, code, kind, cum_c, cum_d, prof_rows, vac_rows):
    cases, neg_c = daily(cum_c); deaths, neg_d = daily(cum_d)
    cases7 = cases.rolling(7, center=True, min_periods=1).mean(); deaths7 = deaths.rolling(7, center=True, min_periods=1).mean()
    pr = prof_rows.sort_values("date")
    last = lambda k: (float(pr[k].dropna().iloc[-1]) if pr[k].notna().any() else None)
    population = last("population")
    profile = {"population": population, "median_age": last("median_age"), "aged_65_older": last("aged_65_older"),
               "aged_70_older": last("aged_70_older"), "life_expectancy": last("life_expectancy"),
               "hospital_beds_per_thousand": last("hospital_beds_per_thousand"), "population_density": last("population_density")}
    if profile["median_age"] and profile["life_expectancy"]:
        profile["ageShare"] = age_shares(profile["median_age"], profile["life_expectancy"], profile["aged_65_older"])
    v = vac_rows.groupby("date").max(numeric_only=True).sort_index()
    full = (v.people_fully_vaccinated.ffill() / population * 100).reindex(idx).ffill().fillna(0) if population else pd.Series(0.0, index=idx)
    strg = v.stringency_index.reindex(idx).ffill() if "stringency_index" in v else pd.Series(np.nan, index=idx)
    vacc = (v.people_vaccinated.ffill() / population * 100).reindex(idx).ffill().fillna(0) if "people_vaccinated" in v and population else full
    os.makedirs(os.path.join(D, "daily"), exist_ok=True)
    pd.DataFrame({"new_cases": cases, "new_cases_7d": cases7.round(1), "new_deaths": deaths, "new_deaths_7d": deaths7.round(2),
                  "vaccinated_pct": vacc.round(2), "fully_vaccinated_pct": full.round(2), "stringency_index": strg.round(1)}).rename_axis("date") \
        .to_csv(os.path.join(D, "daily", code + ".csv"))
    waves = []
    plan = PH_WAVES if code == "PHL" else [(k, l, vv) + find_window(cases7, a, b) for k, l, vv, a, b in ERAS]
    for key, label, variant, a, b in plan:
        c, c7, d, d7 = cases[a:b], cases7[a:b], deaths[a:b], deaths7[a:b]
        if c7.max() <= 0: continue
        R, r, n = growth_R(c7)
        month = c.groupby(c.index.to_period("M")).sum()
        corr, lag = best_lag(cases7[a:pd.Timestamp(b) + pd.Timedelta(days=45)], deaths7[a:pd.Timestamp(b) + pd.Timedelta(days=45)])
        waves.append({
            "key": key, "label": label, "variant": variant, "start": a, "end": b, "days": len(c),
            "cases7": [sig(x) for x in c7], "deaths7": [sig(x) for x in d7],
            "fullyVaccinated": [round(float(x), 1) for x in full[a:b]],
            "stringency": [None if np.isnan(x) else round(float(x)) for x in strg[a:b]],
            "peakDay": c.idxmax().strftime("%Y-%m-%d"), "peakCases": int(c.max()),
            "peak7Day": c7.idxmax().strftime("%Y-%m-%d"), "peak7": round(float(c7.max())),
            "busiestMonth": month.idxmax().strftime("%b %Y"), "busiestMonthCases": int(month.max()),
            "totalCases": int(c.sum()), "totalDeaths": int(d.sum()), "deathsPer100": round(100 * d.sum() / max(1, c.sum()), 2),
            "R": round(R, 2), "growthRate": round(r, 4), "fitDays": n, "deathLagDays": lag, "deathLagCorr": round(corr, 2),
            "vaxAtStart": round(float(vacc[a]), 1), "vaxAtEnd": round(float(vacc[b]), 1)})
    prep = {"days": int(len(cases)), "first": idx[0].strftime("%Y-%m-%d"), "last": idx[-1].strftime("%Y-%m-%d"),
            "negativeCaseCorrections": neg_c, "negativeDeathCorrections": neg_d,
            "totalCases": int(cum_c.iloc[-1]), "totalDeaths": int(cum_d.iloc[-1])}
    return {"name": name, "code": code, "kind": kind, "profile": profile, "waves": waves, "prep": prep}


regions, order = {}, []
countries = []
for loc in C.columns:
    iso = loc2iso.get(loc)
    if not iso or iso.startswith("OWID"): continue
    rows = fu[fu.iso_code == iso]
    pop = rows.population.max()
    if not pop or np.isnan(pop) or pop < MIN_POP: continue
    countries.append((loc, iso, loc2cont.get(loc)))
vac_all = ow[["iso_code", "date", "people_vaccinated"]]


def rows_for(iso):
    p = fu[fu.iso_code == iso]
    v = p[["date", "stringency_index", "people_fully_vaccinated"]].merge(vac_all[vac_all.iso_code == iso][["date", "people_vaccinated"]], on="date", how="outer")
    return p, v


p, v = rows_for("OWID_WRL"); v = v.drop(columns=["stringency_index"])
regions["OWID_WRL"] = build("World", "OWID_WRL", "world", C.sum(axis=1), Dd.sum(axis=1), p, v); order.append("OWID_WRL")
for cont, code in CONTINENTS.items():
    names = [l for l, i, c in countries if c == cont] + [l for l in C.columns if loc2cont.get(l) == cont and l not in [x[0] for x in countries]]
    p, v = rows_for(code); v = v.drop(columns=["stringency_index"])
    regions[code] = build(cont, code, "continent", C[names].sum(axis=1), Dd[names].sum(axis=1), p, v); order.append(code)
for loc, iso, cont in sorted(countries, key=lambda x: x[0]):
    p, v = rows_for(iso)
    regions[iso] = build(loc, iso, "country", C[loc], Dd[loc], p, v)
    regions[iso]["continent"] = cont
    order.append(iso)
for cont, code in list(CONTINENTS.items()) + [(None, "OWID_WRL")]:  # population-weighted age groups where OWID has no age data
    pr = regions[code]["profile"]
    mem = [regions[i]["profile"] for i in order if regions[i]["kind"] == "country" and (cont is None or regions[i].get("continent") == cont) and regions[i]["profile"].get("ageShare")]
    w = np.array([m["population"] for m in mem]); sh = np.array([m["ageShare"] for m in mem])
    if "ageShare" not in pr and len(mem): pr["ageShare"] = [round(float(x), 4) for x in (sh * w[:, None]).sum(0) / w.sum()]
    for k in ("median_age", "aged_65_older", "life_expectancy", "hospital_beds_per_thousand"):
        vals = [(m[k], m["population"]) for m in mem if m.get(k) is not None]
        if pr.get(k) is None and vals: pr[k] = round(sum(a * b for a, b in vals) / sum(b for _, b in vals), 1)

out = {"source": {"jhu": "Johns Hopkins CSSE, cumulative confirmed cases and deaths for every country, 22 Jan 2020 to 9 Mar 2023",
                  "owid": "Our World in Data COVID-19 dataset (population, vaccination, age profile, stringency), 1 Jan 2020 to 14 Aug 2024"},
       "defaultRegion": "OWID_WRL", "pinned": ["OWID_WRL", "PHL"], "order": order, "regions": regions,
       "assumed": {"incubationDays": INCUBATION, "infectiousDays": INFECTIOUS}}
os.makedirs("app", exist_ok=True)
js = "window.DATA = " + json.dumps(out, separators=(",", ":")) + """;
(function (D) { /* the current region's series are exposed as DATA.waves / DATA.profile / DATA.prep */
  D.setRegion = function (code) { const r = D.regions[code] || D.regions[D.defaultRegion]; D.region = r.code; D.country = r.name; D.waves = r.waves; D.profile = r.profile; D.prep = r.prep; return r; };
  D.setRegion(D.defaultRegion);
})(window.DATA);
"""
open("app/data.js", "w").write(js)
print(len(order), "regions;", os.path.getsize("app/data.js") // 1024, "KB")
for c in ["OWID_WRL", "PHL", "OWID_ASI", "USA", "IND", "JPN", "NGA"]:
    r = regions[c]; print(r["name"], r["profile"].get("ageShare"), [(w["key"], w["start"], w["end"], w["days"]) for w in r["waves"]])
