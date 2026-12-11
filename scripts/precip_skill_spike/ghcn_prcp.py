"""Stream one GHCN-Daily by-year file (public AWS bucket noaa-ghcn-pds) and keep
only PRCP rows that passed QC (blank Q flag). Writes <year>.prcp.tsv:
ID \t YYYYMMDD \t tenths-of-mm.   Usage: python ghcn_prcp.py YEAR OUTDIR
"""
import gzip, sys, urllib.request, os
y, out = sys.argv[1], sys.argv[2]
url = f"https://noaa-ghcn-pds.s3.amazonaws.com/csv.gz/by_year/{y}.csv.gz"
n = 0
with urllib.request.urlopen(url) as r, gzip.open(r, 'rt') as g, open(os.path.join(out, f"{y}.prcp.tsv"), 'w') as f:
    for line in g:
        if ',PRCP,' not in line: continue
        p = line.rstrip('\n').split(',')
        # ID,DATE,ELEMENT,VALUE,MFLAG,QFLAG,SFLAG,OBSTIME
        if p[5]: continue                       # failed a QC check
        f.write(f"{p[0]}\t{p[1]}\t{p[3]}\n"); n += 1
print(y, n, flush=True)
