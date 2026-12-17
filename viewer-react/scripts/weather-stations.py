"""Build the Atlas hourly sample and a lazy station index. Requires Python 3.9+.

Meteostat and its data providers, CC BY 4.0. Station fields, hourly variables
and local dates are selected here. Conditions are converted in stationWeather.ts.
https://meteostat.net/docs/license
"""
import csv
import gzip
import json
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import urlopen
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
CACHE = Path(sys.argv[1]) if len(sys.argv) > 1 else None
YEAR = 2026
# Stations chosen for distance and hourly coverage, in the order of chapters.
ROUTE = ("72494 KNYC0 04030 EGLC0 07149 08536 65472 17060 62366 41194 "
         "43002 48456 48694 45007 47771 47687 94767 93119 91182 72494").split()


def read(url):
    dest = CACHE / url.split("/")[-1] if CACHE else None
    if dest and dest.exists():
        raw = dest.read_bytes()
    else:
        with urlopen(url, timeout=30) as f:
            raw = f.read()
        if dest:
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(raw)
    return gzip.decompress(raw).decode("utf-8")


def station(row):
    name = row["name"].get("en") or next(iter(row["name"].values()), row["id"])
    return [row["id"], name, row["location"]["latitude"], row["location"]["longitude"],
            row["timezone"]]


def write(path, data):
    (ROOT / path).write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n")


def main():
    stations = json.loads(read("https://bulk.meteostat.net/v2/stations/lite.json.gz"))
    by_id = {s["id"]: s for s in stations}
    index = []
    for s in stations:
        availability = s["inventory"]["hourly"]
        if not availability.get("start") or not availability.get("end") or not s.get("timezone"):
            continue
        start, end = int(availability["start"][:4]), int(availability["end"][:4])
        # Leave recent sites open ended. The station catalogue can lag the reports.
        index.append([*station(s), start, end if end < YEAR - 1 else None])
    story = json.loads((ROOT / "public/stories/world-postcards.json").read_text())
    dates = defaultdict(set)
    targets = defaultdict(set)
    for idx, scene in enumerate(story["scenes"]):
        sid = ROUTE[idx // 15]
        instant = datetime.fromisoformat(scene["time"].replace("Z", "+00:00"))
        dates[sid].add(instant.astimezone(ZoneInfo(by_id[sid]["timezone"])).date())
        targets[sid].add(int(instant.timestamp() // 3600))

    series = {}
    for sid, days in dates.items():
        archive = read(f"https://data.meteostat.net/hourly/{YEAR}/{sid}.csv.gz")
        zone = ZoneInfo(by_id[sid]["timezone"])
        hours = []
        providers = set()
        for row in csv.DictReader(archive.splitlines()):
            t = datetime(*(int(row[k]) for k in ("year", "month", "day", "hour")), tzinfo=timezone.utc)
            if t.astimezone(zone).date() not in days:
                continue
            values = []
            for key in ("temp", "coco", "cldc", "wspd", "prcp"):
                values.append(float(row[key]) if row.get(key) else None)
                if row.get(key + "_source"):
                    providers.add(row[key + "_source"])
            hours.append([int(t.timestamp() // 3600), *values])
        missing = targets[sid] - {h[0] for h in hours if h[1] is not None}
        if missing:
            raise ValueError(f"Missing temperature in {sid} at UTC hours {missing}")
        series[sid] = {"station": station(by_id[sid]), "providers": sorted(providers), "hours": hours}
    write("src/memory/weatherTrip.json", {"chapters": ROUTE, "series": series})
    write("public/weather-stations.json", index)


if __name__ == "__main__":
    main()
