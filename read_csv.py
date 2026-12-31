
import csv

file_path = "data/register-sample.csv"

with open(file_path, "r", newline="", encoding="utf-8") as file:
    reader = csv.DictReader(file)

    rows = list(reader)

    print("TOTAL BOOKINGS:", len(rows))
    print("\nBOOKING RECORDS:\n")

    for row in rows:
        print(row)
