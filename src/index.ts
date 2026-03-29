export interface CompactorOptions {
  includeFields?: string[] | null;
  dateFields?: string[];
  dateFormat?: "MMDD" | "YYYY-MM-DD";
  arrayHandling?: "compact" | "count";
  minAbbrevLength?: number;
  intelligentAbbrev?: boolean;
  includeLegend?: boolean;
}

export interface CompactorConfig extends CompactorOptions {
  includeFields: string[] | null;
  dateFields: string[];
  dateFormat: "MMDD" | "YYYY-MM-DD";
  arrayHandling: "compact" | "count";
  minAbbrevLength: number;
  intelligentAbbrev: boolean;
  includeLegend: boolean;
}

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | Record<string, unknown>
  | JsonValue[];

export function compactor(json: JsonValue | string, options: CompactorOptions = {}): string {
  const data: JsonValue = typeof json === "string" ? JSON.parse(json) : json;

  const config: CompactorConfig = {
    includeFields: options.includeFields ?? null,
    dateFields: options.dateFields ?? ["created_at", "updated_at", "timestamp", "date"],
    dateFormat: options.dateFormat ?? "MMDD",
    arrayHandling: options.arrayHandling ?? "compact",
    minAbbrevLength: options.minAbbrevLength ?? 1,
    intelligentAbbrev: options.intelligentAbbrev !== false,
    includeLegend: options.includeLegend ?? false,
    ...options,
  };

  // Parse dot notation paths
  function parsePath(path: string): string[] {
    return path.split(".");
  }

  // Check if a path should be included based on includeFields
  function shouldIncludePath(currentPath: string[]): boolean {
    if (!config.includeFields) return true; // Include everything by default

    const pathStr = currentPath.join(".");

    // Check exact match
    if (config.includeFields.includes(pathStr)) return true;

    // Check if current path is a prefix of any include field
    // This ensures we traverse into nested objects
    return config.includeFields.some((field) => {
      const fieldParts = parsePath(field);
      // If includeField is deeper, we need to keep traversing
      return fieldParts.slice(0, currentPath.length).join(".") === pathStr;
    });
  }

  // Check if we should include the value at this exact path
  function shouldIncludeValue(currentPath: string[]): boolean {
    if (!config.includeFields) return true;

    const pathStr = currentPath.join(".");
    return config.includeFields.includes(pathStr);
  }

  // Filter object based on includeFields with dot notation
  function filterObject(obj: JsonValue, currentPath: string[] = []): JsonValue {
    if (typeof obj !== "object" || obj === null) return obj;

    if (Array.isArray(obj)) {
      return obj.map((item) => {
        if (typeof item === "object" && item !== null) {
          return filterObject(item, currentPath);
        }
        return item;
      });
    }

    const filtered: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(obj)) {
      const newPath = [...currentPath, key];

      // Check if we should explore this path
      if (!shouldIncludePath(newPath)) continue;

      // If this exact path is in includeFields, add it
      if (shouldIncludeValue(newPath)) {
        if (typeof value === "object" && value !== null) {
          const filteredValue = filterObject(value as JsonValue, newPath);
          // Only add if the filtered result has content
          if (
            Array.isArray(filteredValue)
              ? filteredValue.length > 0
              : filteredValue &&
                typeof filteredValue === "object" &&
                Object.keys(filteredValue).length > 0
          ) {
            filtered[key] = filteredValue;
          } else if (!Array.isArray(filteredValue) && typeof filteredValue !== "object") {
            filtered[key] = filteredValue;
          }
        } else {
          filtered[key] = value;
        }
      } else if (typeof value === "object" && value !== null) {
        // Keep traversing deeper even if current level isn't included
        const filteredValue = filterObject(value as JsonValue, newPath);
        if (
          Array.isArray(filteredValue)
            ? filteredValue.length > 0
            : filteredValue &&
              typeof filteredValue === "object" &&
              Object.keys(filteredValue).length > 0
        ) {
          filtered[key] = filteredValue;
        }
      }
    }

    return filtered;
  }

  // Auto-generate abbreviation map from filtered data
  const keyFrequency = new Map<string, number>();
  const abbreviationMap = new Map<string, string>();

  function collectKeys(obj: JsonValue, depth: number = 0): void {
    if (typeof obj !== "object" || obj === null) return;

    if (Array.isArray(obj)) {
      obj.forEach((item) => collectKeys(item as JsonValue, depth));
      return;
    }

    Object.keys(obj).forEach((key) => {
      keyFrequency.set(key, (keyFrequency.get(key) || 0) + 1);
      collectKeys((obj as Record<string, unknown>)[key] as JsonValue, depth + 1);
    });
  }

  // Filter first, then collect keys from filtered data
  const filteredData = config.includeFields ? filterObject(data) : data;
  collectKeys(filteredData);

  // Sort keys by frequency (most common first) and length (longer first)
  const sortedKeys = Array.from(keyFrequency.entries())
    .sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return b[0].length - a[0].length;
    })
    .map(([key]) => key);

  // Generate smart abbreviations
  function generateAbbreviation(key: string, existingAbbrevs: Set<string>): string {
    // Strategy 1: Use first letter
    let abbrev = key[0].toLowerCase();
    if (!existingAbbrevs.has(abbrev)) {
      return abbrev;
    }

    // Strategy 2: Use first + last letter
    if (key.length > 1) {
      abbrev = (key[0] + key[key.length - 1]).toLowerCase();
      if (!existingAbbrevs.has(abbrev)) {
        return abbrev;
      }
    }

    // Strategy 3: Use consonants
    const consonants = key.replace(/[aeiou]/gi, "");
    if (consonants.length >= config.minAbbrevLength) {
      abbrev = consonants.slice(0, Math.max(2, config.minAbbrevLength)).toLowerCase();
      if (!existingAbbrevs.has(abbrev)) {
        return abbrev;
      }
    }

    // Strategy 4: Use capital letters for camelCase/PascalCase
    const capitals = key.match(/[A-Z]/g);
    if (capitals && capitals.length > 0) {
      abbrev = capitals.join("").toLowerCase();
      if (!existingAbbrevs.has(abbrev)) {
        return abbrev;
      }
    }

    // Strategy 5: Use underscore parts for snake_case
    if (key.includes("_")) {
      const parts = key.split("_");
      abbrev = parts
        .map((p) => p[0])
        .join("")
        .toLowerCase();
      if (!existingAbbrevs.has(abbrev)) {
        return abbrev;
      }
    }

    // Strategy 6: Use first N characters with incrementing number
    let n = config.minAbbrevLength;
    while (n <= key.length) {
      abbrev = key.slice(0, n).toLowerCase();
      if (!existingAbbrevs.has(abbrev)) {
        return abbrev;
      }
      n++;
    }

    // Strategy 7: Add number suffix
    let counter = 2;
    abbrev = key.slice(0, Math.max(1, config.minAbbrevLength)).toLowerCase();
    while (existingAbbrevs.has(`${abbrev}${counter}`)) {
      counter++;
    }
    return `${abbrev}${counter}`;
  }

  // Build abbreviation map
  const usedAbbrevs = new Set<string>();
  sortedKeys.forEach((key) => {
    const abbrev = generateAbbreviation(key, usedAbbrevs);
    abbreviationMap.set(key, abbrev);
    usedAbbrevs.add(abbrev);
  });

  // Compress any value recursively
  function compressValue(val: unknown, depth: number = 0): string {
    if (val === null || val === undefined) return "";
    if (typeof val === "boolean") return val ? "1" : "0";
    if (typeof val === "number") return val.toString();
    if (typeof val === "string") {
      // Compress dates
      if (val.match(/^\d{4}-\d{2}-\d{2}/)) {
        return formatDate(val);
      }
      // Truncate long strings at deeper levels
      if (val.length > 100 && depth > 2) {
        return val.slice(0, 97) + "...";
      }
      return val;
    }
    if (Array.isArray(val)) {
      return compressArray(val, depth);
    }
    if (typeof val === "object") {
      return compressObject(val as Record<string, unknown>, depth);
    }
    return String(val);
  }

  function formatDate(dateStr: string): string {
    const d = new Date(dateStr);
    if (config.dateFormat === "MMDD") {
      return `${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
    }
    if (config.dateFormat === "YYYY-MM-DD") {
      return dateStr.split("T")[0];
    }
    return dateStr.split("T")[0];
  }

  function compressArray(arr: unknown[], depth: number): string {
    if (arr.length === 0) return "[]";

    if (config.arrayHandling === "count") {
      return `[${arr.length}]`;
    }

    // If all items are primitives, join them
    if (arr.every((item) => typeof item !== "object" || item === null)) {
      return arr.map((v) => compressValue(v, depth + 1)).join(",");
    }

    // If objects, compress each with newline separator for readability
    const compressed = arr.map((item, i) => {
      if (typeof item === "object" && item !== null) {
        return compressObject(item as Record<string, unknown>, depth + 1);
      }
      return compressValue(item, depth + 1);
    });

    // Use | for inline, \n for top-level arrays
    return depth === 0 ? compressed.join("\n") : compressed.join("|");
  }

  function compressObject(obj: Record<string, unknown>, depth: number = 0): string {
    const pairs: string[] = [];

    for (const [key, value] of Object.entries(obj)) {
      const abbrevKey = abbreviationMap.get(key) || key;
      const compressedValue = compressValue(value, depth + 1);

      if (compressedValue !== "") {
        pairs.push(`${abbrevKey}:${compressedValue}`);
      }
    }

    return pairs.join("|");
  }

  // Main compression logic
  let result: string;
  if (Array.isArray(filteredData)) {
    result = compressArray(filteredData, 0);
  } else {
    result = compressObject(filteredData as Record<string, unknown>);
  }

  // Add legend if requested
  if (config.includeLegend) {
    const legend = Array.from(abbreviationMap.entries())
      .sort((a, b) => a[1].localeCompare(b[1]))
      .map(([key, abbrev]) => `${abbrev}=${key}`)
      .join(" ");
    return `# ${legend}\n${result}`;
  }

  return result;
}

interface DecompactorOptions {
  legend?: Record<string, string>;
}

export function decompactor(
  compressed: string,
  options: DecompactorOptions = {},
): Record<string, unknown> | Record<string, unknown>[] {
  const lines = compressed.split("\n");
  let abbreviationMap: Record<string, string> = {};
  let dataStartIndex = 0;

  // Parse legend if present
  if (lines[0] && lines[0].startsWith("#")) {
    const legend = lines[0].slice(1).trim();
    legend.split(" ").forEach((pair) => {
      const [abbrev, key] = pair.split("=");
      abbreviationMap[abbrev] = key;
    });
    dataStartIndex = 1;
  } else if (options.legend) {
    abbreviationMap = options.legend;
  }

  // Reverse the abbreviation map
  function expandObject(str: string): Record<string, unknown> {
    const obj: Record<string, unknown> = {};
    const pairs = str.split("|");

    pairs.forEach((pair) => {
      const colonIndex = pair.indexOf(":");
      if (colonIndex === -1) return;

      const abbrev = pair.slice(0, colonIndex);
      const value = pair.slice(colonIndex + 1);
      const fullKey = abbreviationMap[abbrev] || abbrev;

      obj[fullKey] = expandValue(value);
    });

    return obj;
  }

  function expandValue(val: string): unknown {
    if (val === "1") return true;
    if (val === "0") return false;
    if (val === "[]") return [];
    if (!isNaN(Number(val)) && val !== "") return Number(val);

    // Check if it's a compressed object
    if (val.includes(":")) {
      return expandObject(val);
    }

    // Check if it's an array
    if (val.includes("|")) {
      return val.split("|").map(expandValue);
    }

    if (val.includes(",")) {
      return val.split(",").map(expandValue);
    }

    return val;
  }

  const dataLines = lines.slice(dataStartIndex).filter((l) => l.trim());

  if (dataLines.length === 1) {
    return expandObject(dataLines[0]);
  }

  return dataLines.map((line) => expandObject(line));
}
