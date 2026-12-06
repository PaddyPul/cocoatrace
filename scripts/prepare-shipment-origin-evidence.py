#!/usr/bin/env python3
"""Join a supplier's plot CSV and GeoJSON with its shipment's recorded movements."""
import argparse
import csv
import json
from pathlib import Path

PLOT_FIELDS = {
    "id", "producer", "country", "hectares", "locationEvidence",
    "landUseEvidence", "legalityEvidence",
}


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def prepare(plots_path, geometry_path, movements_path):
    geojson = read_json(geometry_path)
    if geojson["type"] != "FeatureCollection":
        raise ValueError("Plot geometry must be a GeoJSON FeatureCollection")
    geometries = {}
    for feature in geojson["features"]:
        plot_id = feature["properties"]["plotId"]
        if not isinstance(plot_id, str) or not plot_id.strip():
            raise ValueError("Every geometry needs a nonempty properties.plotId")
        plot_id = plot_id.strip()
        if plot_id in geometries:
            raise ValueError(f"Duplicate plot geometry: {plot_id}")
        geometries[plot_id] = feature["geometry"]

    plots = []
    seen = set()
    with plots_path.open(encoding="utf-8-sig", newline="") as csv_file:
        reader = csv.DictReader(csv_file)
        if set(reader.fieldnames or []) != PLOT_FIELDS or len(reader.fieldnames) != len(PLOT_FIELDS):
            raise ValueError("Plot CSV requires these columns: " + ", ".join(sorted(PLOT_FIELDS)))
        for row in reader:
            if None in row or any(value is None for value in row.values()):
                raise ValueError(f"Wrong number of columns on CSV line {reader.line_num}")
            values = {key: value.strip() for key, value in row.items()}
            plot_id = values["id"]
            if not plot_id or plot_id in seen:
                raise ValueError(f"Missing or duplicate plot ID on CSV line {reader.line_num}")
            seen.add(plot_id)
            plot = {key: value for key, value in values.items() if value}
            plot["hectares"] = float(values["hectares"])
            plot["geometry"] = geometries.get(plot_id)
            plots.append(plot)
    if geometries.keys() - seen:
        raise ValueError("GeoJSON contains geometry for a plot absent from the CSV")

    movements = read_json(movements_path)
    if set(movements) != {"productCode", "productionPeriod", "activities", "allocations"}:
        raise ValueError("Movements JSON requires productCode, productionPeriod, activities and allocations")
    return {**movements, "plots": plots}


def workspace_path(value):
    """Limit CLI file access to the directory where the command is run."""
    root = Path.cwd().resolve()
    resolved = Path(value).resolve()
    if not resolved.is_relative_to(root):
        raise argparse.ArgumentTypeError("File must be inside the working directory")
    return resolved


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plots", type=workspace_path, required=True)
    parser.add_argument("--geojson", type=workspace_path, required=True)
    parser.add_argument("--movements", type=workspace_path, required=True)
    parser.add_argument("--output", type=workspace_path, required=True)
    args = parser.parse_args()
    try:
        record = prepare(args.plots, args.geojson, args.movements)
        payload = json.dumps(record, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        # Keep room for the API request envelope under the app's existing JSON limit.
        if len(payload.encode("utf-8")) > 100 * 1024 - 256:
            raise ValueError("Shipment evidence exceeds the supported upload size")
        with args.output.open("x", encoding="utf-8") as output:
            output.write(payload + "\n")
    except (AttributeError, KeyError, OSError, TypeError, ValueError) as error:
        parser.exit(1, f"Unable to prepare shipment evidence: {error}\n")


if __name__ == "__main__":
    main()
