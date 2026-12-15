# -*- coding: utf-8 -*-
"""Extrai Atendimentos das planilhas XLSM, deduplica overlap out–dez e gera JSON + logo."""

from __future__ import annotations

import json
import re
import shutil
from collections import Counter
from datetime import datetime
from pathlib import Path
from zipfile import ZipFile

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
BASE_DIR = ROOT / "base"
DATA_OUT = ROOT / "data" / "atendimentos.json"
LOGO_OUT = ROOT / "assets" / "logo" / "clinica-redes.png"
META_OUT = ROOT / "data" / "meta.json"

# Arquivo sem "(Gustavo)" = equipe Raul; com "(Gustavo)" = equipe Gustavo
SOURCES = [
    {"path": "2024 Clínica Redes l Produção.xlsm", "year": 2024, "equipe": "Raul"},
    {"path": "2024 Clínica Redes l Produção (Gustavo).xlsm", "year": 2024, "equipe": "Gustavo"},
    {"path": "2025 Clínica Redes l Produção.xlsm", "year": 2025, "equipe": "Raul"},
    {"path": "2025 Clínica Redes l Produção (Gustavo).xlsm", "year": 2025, "equipe": "Gustavo"},
    {"path": "2026 Clínica Redes l Produção.xlsm", "year": 2026, "equipe": "Raul"},
    {"path": "2026 Clínica Redes l Produção (Gustavo).xlsm", "year": 2026, "equipe": "Gustavo"},
]


def norm_text(value) -> str:
    if value is None:
        return ""
    text = str(value).strip()
    text = re.sub(r"\s+", " ", text)
    return text


def norm_key_part(value) -> str:
    return norm_text(value).upper()


def to_number(value):
    if value is None or value == "":
        return None
    if isinstance(value, (int, float)):
        return float(value)
    text = str(value).strip().replace("R$", "").replace(" ", "")
    if not text:
        return None
    # BR format 1.234,56
    if "," in text and "." in text:
        text = text.replace(".", "").replace(",", ".")
    elif "," in text:
        text = text.replace(",", ".")
    try:
        return float(text)
    except ValueError:
        return None


def to_date(value):
    if isinstance(value, datetime):
        return value.date()
    if value is None:
        return None
    text = str(value).strip()
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y"):
        try:
            return datetime.strptime(text[:10], fmt).date()
        except ValueError:
            continue
    return None


def normalize_situacao(value: str) -> str:
    s = norm_text(value)
    low = s.lower()
    if "atendido" in low:
        return "Atendido"
    if "abonada" in low:
        return "Falta Abonada"
    if "justificada" in low and "não" not in low and "nao" not in low:
        return "Falta Justificada"
    if "falta" in low:
        return "Falta Não Justificada"
    return s or "Não informado"


def is_avaliacao(tipo: str) -> bool:
    t = tipo.lower()
    if "avalia" not in t:
        return False
    # Evita "Pilates (avaliação)" misturar com 1º atendimento clínico
    if "pilates" in t:
        return False
    return True


def canonicalize_tipo(tipo: str) -> str:
    """Unifica capitalização inconsistente e variações de avaliação clínica."""
    key = tipo.strip().lower()
    # 1º atendimento, cortesia, etc. → um só rótulo (Pilates avaliação fica separado)
    if "avalia" in key and "pilates" not in key:
        return "Avaliação"
    mapping = {
        "fisioterapia (avulso)": "Fisioterapia (Avulso)",
        "fisioterapia (cortesia)": "Fisioterapia (cortesia)",
        "fisioterapia (ginásio)": "Fisioterapia (Ginásio)",
        "fisioterapia - cortesia": "Fisioterapia (cortesia)",
        "condicionamento funcional (pacote)": "Condicionamento Funcional (pacote)",
        "lca promo": "LCA Promo",
        "terapia por ondas de choque - toc": "Terapia por Ondas de Choque - TOC",
        "pilates - cortesia": "Pilates (cortesia)",
    }
    return mapping.get(key, tipo)


def load_atendimentos(path: Path, year: int, equipe: str) -> list[dict]:
    wb = openpyxl.load_workbook(path, data_only=True, keep_vba=False, read_only=True)
    if "Atendimentos" not in wb.sheetnames:
        wb.close()
        raise ValueError(f"Aba Atendimentos ausente em {path.name}")

    ws = wb["Atendimentos"]
    header_idx = None
    rows: list[dict] = []

    for row in ws.iter_rows(values_only=True):
        vals = list(row)
        if header_idx is None:
            joined = [norm_key_part(v) for v in vals]
            if "PROFISSIONAL" in joined and "PACIENTE" in joined:
                header = [norm_text(v) if v is not None else f"COL{j}" for j, v in enumerate(vals)]
                header_idx = {h.upper(): j for j, h in enumerate(header)}
            continue

        def get(*names):
            for name in names:
                j = header_idx.get(name.upper())
                if j is not None and j < len(vals):
                    return vals[j]
            return None

        paciente = norm_text(get("PACIENTE"))
        profissional = norm_text(get("PROFISSIONAL"))
        if not paciente and not profissional:
            continue

        data = to_date(get("DATA"))
        if data is None:
            continue

        tipo = canonicalize_tipo(norm_text(get("TIPO DE ATENDIMENTO", "TIPO")) or "Não informado")
        situacao = normalize_situacao(get("SITUAÇÃO", "SITUACAO"))
        valor = to_number(get("VALOR", "valor", "Valor2", "val gráfico"))

        rows.append(
            {
                "paciente": paciente,
                "profissional": profissional,
                "tipo": tipo,
                "situacao": situacao,
                "data": data.isoformat(),
                "ano": data.year,
                "mes": data.month,
                "valor": valor if valor is not None else 0.0,
                "equipe": equipe,
                "fonte_ano": year,
                "avaliacao": is_avaliacao(tipo),
            }
        )

    wb.close()
    return rows


def dedupe_key(rec: dict) -> tuple:
    return (
        rec["equipe"],
        norm_key_part(rec["paciente"]),
        norm_key_part(rec["profissional"]),
        rec["data"],
        norm_key_part(rec["tipo"]),
    )


def merge_records(all_rows: list[dict]) -> list[dict]:
    """Prioridade: planilha de ano mais recente vence em conflito (valor/registro)."""
    best: dict[tuple, dict] = {}
    for rec in all_rows:
        key = dedupe_key(rec)
        current = best.get(key)
        if current is None or rec["fonte_ano"] > current["fonte_ano"]:
            best[key] = rec
    # Remove campo interno de prioridade
    out = []
    for rec in best.values():
        clean = {k: v for k, v in rec.items() if k != "fonte_ano"}
        out.append(clean)
    out.sort(key=lambda r: (r["data"], r["equipe"], r["paciente"]))
    return out


def extract_logo() -> None:
    LOGO_OUT.parent.mkdir(parents=True, exist_ok=True)
    # Prefer logo completo da planilha 2025 Raul
    source = BASE_DIR / "2025 Clínica Redes l Produção.xlsm"
    with ZipFile(source) as zf:
        data = zf.read("xl/media/image1.png")
    LOGO_OUT.write_bytes(data)


def build_meta(records: list[dict]) -> dict:
    dates = [r["data"] for r in records]
    return {
        "gerado_em": datetime.now().isoformat(timespec="seconds"),
        "total_registros": len(records),
        "periodo": {"inicio": min(dates), "fim": max(dates)} if dates else None,
        "equipes": sorted({r["equipe"] for r in records}),
        "situacoes": sorted(Counter(r["situacao"] for r in records)),
        "tipos": sorted({r["tipo"] for r in records}),
        "paleta": {
            "teal": "#23A1B0",
            "teal_soft": "#6DACB4",
            "teal_muted": "#A2C9CE",
            "teal_wash": "#D0E6E9",
            "ink": "#1F1F1F",
            "slate": "#44546A",
            "surface": "#F4F8F9",
            "white": "#FFFFFF",
        },
    }


def main() -> None:
    DATA_OUT.parent.mkdir(parents=True, exist_ok=True)
    all_rows: list[dict] = []
    source_stats = []

    for src in SOURCES:
        path = BASE_DIR / src["path"]
        if not path.exists():
            raise FileNotFoundError(path)
        rows = load_atendimentos(path, src["year"], src["equipe"])
        source_stats.append(
            {
                "arquivo": src["path"],
                "equipe": src["equipe"],
                "fonte_ano": src["year"],
                "linhas": len(rows),
            }
        )
        print(f"Lido {src['path']}: {len(rows)} linhas")
        all_rows.extend(rows)

    before = len(all_rows)
    merged = merge_records(all_rows)
    after = len(merged)
    print(f"Deduplicação: {before} -> {after} (removidos {before - after})")

    payload = {
        "meta": build_meta(merged),
        "fontes": source_stats,
        "registros": merged,
    }
    DATA_OUT.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    META_OUT.write_text(
        json.dumps({"meta": payload["meta"], "fontes": source_stats}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    extract_logo()
    print(f"JSON: {DATA_OUT}")
    print(f"Logo: {LOGO_OUT}")


if __name__ == "__main__":
    main()
