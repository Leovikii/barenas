import { createTheme } from "@mantine/core";

export const theme = createTheme({
  fontFamily: 'Inter, "Segoe UI", "Microsoft YaHei", system-ui, sans-serif',
  primaryColor: "rose",
  primaryShade: 5,
  autoContrast: true,
  defaultRadius: "md",
  colors: {
    dark: [
      "#cdd6f4",
      "#bac2de",
      "#a6adc8",
      "#9399b2",
      "#585b70",
      "#45475a",
      "#313244",
      "#1e1e2e",
      "#181825",
      "#11111b",
    ],
    rose: [
      "#fff1fa",
      "#fce7f6",
      "#fbdff3",
      "#fad6ef",
      "#f7cbea",
      "#f5c2e7",
      "#ecaddc",
      "#df94cc",
      "#c574af",
      "#ac5294",
    ],
  },
});
