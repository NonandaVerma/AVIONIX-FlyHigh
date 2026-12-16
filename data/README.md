# `data/` — source datasets the build depends on

These files are **build inputs**, not documentation and not reference material.
Deleting them breaks the commands listed below.

They were moved here on 2026-12-15 out of `research/` and `experiments/`, which
were vendored upstream checkouts kept only for reference. Mixing live build
inputs into a folder people reasonably expect to be disposable was a hazard: the
OurAirports CSVs in particular were **untracked by git**, so deleting that folder
would have destroyed the only copy.

## `ourairports/` — airport and runway source data

`airports.csv` (12.8 MB) and `runways.csv` (4.1 MB) from
<https://davidmegginson.github.io/ourairports-data/>, **public domain (CC0)**.

Consumed by:

```
node scripts/build-nav-database.mjs data/ourairports/airports.csv data/ourairports/runways.csv
```

which regenerates `src/navigation/navDatabase.json` (488 airports, 159 runways)
and underpins `src/environment/airportCatalogue.js`. Required to add any new
airport to the catalogue.

## `terrain-tiles/` — AWS Terrarium elevation fixtures

Six PNG tiles (z10–z15) covering KHAF, captured from the AWS Terrarium open
dataset. Consumed by `scripts/validate-terrain-elevation.mjs`, which decodes
their RGB elevation and compares it against published airport elevations.

Fixtures rather than live downloads so the check is deterministic and runs
offline. The script skips any tile that is absent rather than failing.
