# DSC540 – Data Preparation

Coursework for DSC540 (Data Preparation), MS in Data Science, Bellevue University.

## Layout

```
data/
  raw/            # original data files, never edited in place
  interim/        # smaller extracts of large files
week01-02/        # one consolidated notebook per assignment
week03-04/
term-project/     # run by GitHub Actions, see below
```

## Assignments

| Weeks | Notebook | Covers | Due |
|---|---|---|---|
| 1–2 | `week01-02/DSC540_Week01-02_Assignment.ipynb` | Python list basics, Matplotlib line chart (world population), Data Wrangling Workshop Activities 1.01, 1.02, 2.01, 2.02 | Sun of Week 2, 11:59 p.m. CT |
| 3–4 | `week03-04/DSC540_Week03-04_Assignment.ipynb` | Data Wrangling Workshop Activities 3.01, 4.01, pandas Series arithmetic | Sun of Week 4, 11:59 p.m. CT |
| Term project | `term-project/DSC540_Milestone2.ipynb` | Milestone 2: cleaning the BLS flat file | On Blackboard |

## Review site

`index.html` + `site/` is a GitHub Pages site that shows each notebook, read straight from the `.ipynb` on `main`, so it's always current. Press **✎ review** to edit a cell's text directly or leave a note on it; everything is kept in the browser. The review page copies it all as one message to paste to Claude, who applies the edits to the notebook. Each item in the export carries a ref (`[e:…]` or `[n:…]`). After a round, Claude lists the handled refs in `site/applied.json`, and the site removes those edits and notes on its next load.

To add a notebook, add an entry to `site/notebooks.json`. When `site/app.js` or `site/style.css` changes, bump the `?v=` number on both in `index.html`, so open pages pick up the new version.

## Term project notebooks

When a notebook in `term-project/` changes on `main`, GitHub Actions runs it and saves the results back to the repo. The Census API key is a repository secret named `CENSUS_API_KEY`.

## Data sources

- `MSA_M2025_dl.xlsx` – the full BLS [May 2025 OEWS metro file](https://www.bls.gov/oes/tables.htm), unchanged (term project Milestone 2)
- `bls_data_scientists_may2025.csv` – data scientist rows (15-2051) from the BLS [May 2025 OEWS metro file](https://www.bls.gov/oes/tables.htm), values unchanged
- `world-population.xlsm` – Bellevue course files (Weeks 1–2)
- `pride-and-prejudice-ch01.txt`, `sales_record.csv`, `Boston_housing.csv`, `adult_income_data.csv`, `adult_income_names.txt` – [PacktWorkshops/The-Data-Wrangling-Workshop](https://github.com/PacktWorkshops/The-Data-Wrangling-Workshop)

## Environment

Anaconda (Python 3), Jupyter, pandas, Matplotlib. Reading `.xlsm` with pandas needs `openpyxl`.
