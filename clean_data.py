
import csv
import os
from datetime import datetime

input_file = "data/register-sample.csv"

output_folder = "output"
os.makedirs(output_folder, exist_ok=True)

clean_file = os.path.join(output_folder, "clean_bookings.csv")
unread_file = os.path.join(output_folder, "unread_rows.csv")

# Standard venue names
venue_mapping = {
    "vn": "VN",
    "vijay nagar": "VN",
    "rau": "RAU",
    "pl": "PL",
    "palasia": "PL"
}

# Supported date formats that include a year
date_formats = [
    "%d/%m/%Y",
    "%d/%m/%y",
    "%d-%m-%Y",
    "%d-%m-%y",
    "%Y-%m-%d",
    "%d-%b-%y",
    "%m/%d/%Y"
]

clean_rows = []
unread_rows = []

with open(input_file, "r", newline="", encoding="utf-8") as file:
    reader = csv.DictReader(file)

    for row in reader:
        reasons = []

        # Clean venue
        original_venue = row["venue"].strip()
        venue_key = original_venue.casefold()

        if venue_key in venue_mapping:
            row["venue"] = venue_mapping[venue_key]
        else:
            reasons.append("Unknown or unconfirmed venue")

        # Clean date
        original_date = row["date"].strip()
        converted_date = None

        for date_format in date_formats:
            try:
                converted_date = datetime.strptime(
                    original_date, date_format
                )
                break
            except ValueError:
                continue

        if converted_date:
            row["date"] = converted_date.strftime("%Y-%m-%d")
        else:
            reasons.append(
                "Missing year or invalid/unrecognized date"
            )

        # Separate clean and unreadable records
        if reasons:
            row["reason"] = "; ".join(reasons)
            unread_rows.append(row)
        else:
            clean_rows.append(row)

# Save clean records
if clean_rows:
    with open(clean_file, "w", newline="", encoding="utf-8") as file:
        writer = csv.DictWriter(
            file, fieldnames=clean_rows[0].keys()
        )
        writer.writeheader()
        writer.writerows(clean_rows)

# Save unreadable records
if unread_rows:
    with open(unread_file, "w", newline="", encoding="utf-8") as file:
        writer = csv.DictWriter(
            file, fieldnames=unread_rows[0].keys()
        )
        writer.writeheader()
        writer.writerows(unread_rows)

print("DATA CLEANING COMPLETED!")
print("-------------------------")
print("Total bookings:", len(clean_rows) + len(unread_rows))
print("Clean bookings:", len(clean_rows))
print("Unreadable bookings:", len(unread_rows))

print("\nUnreadable row reasons:")

for row in unread_rows:
    print("Row", row["row_no"], "-", row["reason"])

print("\nOutput files saved inside the output folder.")

