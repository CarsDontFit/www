from os.path import dirname, join

SRC = dirname(__file__)
ROOT = dirname(SRC)
DATA = join(ROOT, 'data')
RAW = join(DATA, 'raw')
PROCESSED = join(DATA, 'processed')
WWW_DATA = join(ROOT, 'www', 'public', 'data')
