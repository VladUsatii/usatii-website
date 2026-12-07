import { utils } from "xlsx";
import { within } from "./model";

// The payroll workbook gives each employee a pair of columns, starting on row 3.
export function commissionWorkbook(data, period) {
  const people = new Map();
  for (const row of data.rows) {
    const allocations = data.comparison
      ? row.allocations.filter((line) => within(line.date, period))
      : row.state === "Approved"
        ? row.lines.filter((line) => !line.paidDate)
        : [];
    for (const line of allocations) {
      const key = line.name.trim().toLowerCase();
      if (!people.has(key)) people.set(key, { name: line.name, jobs: [] });
      people
        .get(key)
        .jobs.push({
          label: row.job + " (" + row.stage + ")",
          cents: line.amount,
        });
    }
  }
  const columns = [...people.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const count = Math.max(10, ...columns.map((person) => person.jobs.length));
  const rows = Array.from({ length: count + 5 }, () => []);
  rows[0] = [
    data.comparison
      ? "Historical commission allocations"
      : "Approved unpaid commissions",
    period.start + " through " + period.end,
  ];
  columns.forEach(({ name, jobs }, i) => {
    const c = i * 2;
    rows[2][c] = name;
    rows[3][c] = "Job #";
    rows[3][c + 1] = "Commission";
    jobs.forEach((job, j) => {
      rows[4 + j][c] = job.label;
      rows[4 + j][c + 1] = { t: "n", v: job.cents / 100, z: '"$"#,##0.00' };
    });
    const letter = utils.encode_col(c + 1);
    rows[count + 4][c] = "Total";
    rows[count + 4][c + 1] = {
      t: "n",
      v: jobs.reduce((sum, job) => sum + job.cents, 0) / 100,
      f: "SUM(" + letter + "5:" + letter + (count + 4) + ")",
      z: '"$"#,##0.00',
    };
  });
  const sheet = utils.aoa_to_sheet(rows);
  sheet["!cols"] = columns.flatMap(() => [{ wch: 28 }, { wch: 18 }]);
  const book = utils.book_new();
  const [, month, day] = period.end.split("-");
  utils.book_append_sheet(
    book,
    sheet,
    String(Number(month)) + String(Number(day)),
  );
  return book;
}
