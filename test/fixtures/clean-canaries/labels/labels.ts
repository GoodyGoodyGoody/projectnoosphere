export const parseLabels = (text: string): string[] => (text.trim() === "" ? [] : text.split(","));
