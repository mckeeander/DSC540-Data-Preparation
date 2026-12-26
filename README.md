# DSC540 – Data Preparation

Coursework for DSC540 (Data Preparation), MS in Data Science, Bellevue University.

## Layout

```
data/
  raw/            # original data files, never edited in place
  interim/        # smaller extracts of large files
week01-02/        # one consolidated notebook per assignment
week03-04/
week05-06/
week07-08/ … week11/   # starters, not begun
term-project/     # run by GitHub Actions, see below
```

## Assignments

| Weeks | Notebook | Covers | Due |
|---|---|---|---|
| 1–2 | `week01-02/DSC540_Week01-02_Assignment.ipynb` | Python list basics, Matplotlib line chart (world population), Data Wrangling Workshop Activities 1.01, 1.02, 2.01, 2.02 | 12/13/26 |
| 3–4 | `week03-04/DSC540_Week03-04_Assignment.ipynb` | Data Wrangling Workshop Activities 3.01, 4.01, pandas Series arithmetic | 1/17/27 |
| 5–6 | `week05-06/DSC540_Week05-06_Assignment.ipynb` | Data Wrangling Workshop Activities 5.01, 6.01, SQLite database | 1/31/27 |
| 7–8 | `week07-08/DSC540_Week07-08_Assignment.ipynb` | Not started | 2/14/27 |
| 9–10 | `week09-10/DSC540_Week09-10_Assignment.ipynb` | Not started | 2/28/27 |
| 11 | `week11/DSC540_Week11_Assignment.ipynb` | Not started | 3/7/27 |
| Term project | `term-project/DSC540_Milestone1.ipynb` | Milestone 1: identifying datasets | 1/17/27 |
| Term project | `term-project/DSC540_Milestone2.ipynb` | Milestone 2: cleaning the BLS flat file | 1/31/27 |
| Term project | `term-project/DSC540_Milestone3.ipynb` | Milestone 3: cleaning Wikipedia's metro tables | 2/14/27 |
| Term project | `term-project/DSC540_Milestone4.ipynb` | Milestone 4: cleaning Census rent and income from the API | 2/28/27 |
| Term project | `term-project/DSC540_Milestone5.ipynb` | Not started | 3/7/27 |

## Review site

`index.html` + `site/` is a GitHub Pages site that shows each notebook, read straight from the `.ipynb` on `main`, so it's always current. Tap a cell to edit its text or leave a note on it; everything is kept in the browser. The changes list copies it all as one message to paste to Claude, who applies the edits to the notebook. Each item in the export carries a ref (`[e:…]` or `[n:…]`). After a round, Claude lists the handled refs in `site/applied.json`, and the site removes those edits and notes on its next load.

To add a notebook, add an entry to `site/notebooks.json`. `group` is its heading on the home page and `sub` an optional smaller heading under that. When `site/app.js` or `site/style.css` changes, bump the `?v=` number on both in `index.html`, so open pages pick up the new version.

## Term project notebooks

When a notebook in `term-project/` changes on `main`, GitHub Actions runs it and saves the results back to the repo. The Census API key is a repository secret named `CENSUS_API_KEY`.

## Data sources

- `MSA_M2025_dl.xlsx` – the full BLS [May 2025 OEWS metro file](https://www.bls.gov/oes/tables.htm), unchanged (term project Milestone 2)
- `bls_data_scientists_may2025.csv` – data scientist rows (15-2051) from the BLS [May 2025 OEWS metro file](https://www.bls.gov/oes/tables.htm), values unchanged
- `world-population.xlsm` – Bellevue course files (Weeks 1–2)
- `gdp-nominal-wikipedia.htm` – Wikipedia's "List of countries by GDP (nominal)" as saved in September 2018, renamed from the copy in the Packt repository below (Activity 5.01)
- `visit_data.csv`, `pride-and-prejudice-ch01.txt`, `sales_record.csv`, `Boston_housing.csv`, `adult_income_data.csv`, `adult_income_names.txt` – [PacktWorkshops/The-Data-Wrangling-Workshop](https://github.com/PacktWorkshops/The-Data-Wrangling-Workshop)

## Environment

Anaconda (Python 3), Jupyter, pandas, Matplotlib. Reading `.xlsm` with pandas needs `openpyxl`. Reading HTML needs `beautifulsoup4` and `lxml`.
