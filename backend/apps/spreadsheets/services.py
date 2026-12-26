import csv
from dataclasses import dataclass
import os
from typing import Any, Dict, List, Optional
import pandas as pd


@dataclass
class ParsedSheet:
    sheet_name: str
    headers: List[str]
    rows: List[Dict[str, Any]]


@dataclass
class SpreadsheetOutput:
    sheets: List[ParsedSheet]
    full_text: str
    warnings: List[str]


class SpreadsheetService:
    @staticmethod
    def parse_spreadsheet(file_path: str, ext: str, filename: Optional[str] = None) -> SpreadsheetOutput:
        warnings: List[str] = []
        sheets: List[ParsedSheet] = []
        text_chunks: List[str] = []

        if ext == ".csv":
            delimiter = ","
            with open(file_path, "r", encoding="utf-8-sig", errors="replace") as fh:
                sample = fh.read(4096)
                try:
                    dialect = csv.Sniffer().sniff(sample, delimiters=",;\t|")
                    delimiter = dialect.delimiter
                except csv.Error:
                    delimiter = ","
            df = pd.read_csv(file_path, sep=delimiter, encoding="utf-8-sig", on_bad_lines="warn", dtype=str)
            label_name = os.path.basename(filename or file_path)
            frames = {f"CSV ({label_name})": df}
        else:
            engine = "openpyxl" if ext == ".xlsx" else "xlrd"
            frames = pd.read_excel(file_path, sheet_name=None, engine=engine, dtype=str)

        for name, df in frames.items():
            if df.empty:
                warnings.append(f"Worksheet '{name}' is empty.")
                continue
            df = df.dropna(how="all")
            headers = [str(c).strip() for c in df.columns]
            rows: List[Dict[str, Any]] = []
            for idx, record in enumerate(df.fillna("").to_dict(orient="records"), start=2):
                clean_rec = {"__row_number": idx}
                for h in headers:
                    clean_rec[h] = record.get(h, "")
                rows.append(clean_rec)
            sheets.append(ParsedSheet(sheet_name=name, headers=headers, rows=rows))
            preview = "\n".join(
                f"Row {r['__row_number']}: " + " | ".join(f"{h}={r.get(h, '')}" for h in headers)
                for r in rows[:200]
            )
            text_chunks.append(f"[Sheet: {name}]\nHeaders: {' | '.join(headers)}\n{preview}")

        if not sheets:
            raise ValueError("Spreadsheet contains no readable rows across any worksheet.")

        return SpreadsheetOutput(sheets=sheets, full_text="\n\n".join(text_chunks), warnings=warnings)
