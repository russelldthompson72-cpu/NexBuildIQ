export const MAX_CSV_IMPORT_BYTES = 2 * 1024 * 1024;
const MAX_CSV_RECORDS = 10_001;
const MAX_CSV_COLUMNS = 100;
const MAX_CSV_CELL_CHARACTERS = 65_536;

export function parseCsv(content: string): string[][] {
  if (Buffer.byteLength(content, "utf8") > MAX_CSV_IMPORT_BYTES) {
    throw new Error("CSV files must be 2 MB or smaller.");
  }

  const source = content.startsWith("\uFEFF") ? content.slice(1) : content;
  const records: string[][] = [];
  let record: string[] = [];
  let cell = "";
  let inQuotes = false;
  let closedQuote = false;
  let cellStarted = false;

  const append = (value: string) => {
    cell += value;
    cellStarted = true;
    if (cell.length > MAX_CSV_CELL_CHARACTERS) {
      throw new Error("CSV cells cannot exceed 65,536 characters.");
    }
  };
  const finishCell = () => {
    record.push(cell);
    cell = "";
    cellStarted = false;
    closedQuote = false;
    if (record.length > MAX_CSV_COLUMNS) {
      throw new Error(`CSV files cannot exceed ${MAX_CSV_COLUMNS} columns.`);
    }
  };
  const finishRecord = () => {
    finishCell();
    records.push(record);
    record = [];
    if (records.length > MAX_CSV_RECORDS) {
      throw new Error("CSV files cannot exceed 10,000 data rows.");
    }
  };

  for (let index = 0; index < source.length; index++) {
    const character = source[index]!;
    const next = source[index + 1] ?? "";

    if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(character)) {
      throw new Error("CSV content cannot contain unsupported control characters.");
    }

    if (inQuotes) {
      if (character === '"' && next === '"') {
        append('"');
        index++;
      } else if (character === '"') {
        inQuotes = false;
        closedQuote = true;
      } else {
        append(character);
      }
      continue;
    }

    if (closedQuote) {
      if (character === " " || character === "\t") continue;
      if (character !== "," && character !== "\r" && character !== "\n") {
        throw new Error("Unexpected content after a quoted CSV cell.");
      }
    }

    if (character === ",") {
      finishCell();
      continue;
    }
    if (character === "\r" || character === "\n") {
      finishRecord();
      if (character === "\r" && next === "\n") index++;
      continue;
    }
    if (character === '"') {
      if (cellStarted || cell.length) throw new Error("Quotes must start at the beginning of a CSV cell.");
      inQuotes = true;
      cellStarted = true;
      continue;
    }
    append(character);
  }

  if (inQuotes) throw new Error("CSV contains an unclosed quoted cell.");
  if (cellStarted || cell.length || record.length || closedQuote) finishRecord();
  if (!records.length) throw new Error("CSV must contain a header row.");
  return records;
}
