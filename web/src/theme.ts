import {
  createTheme,
  DEFAULT_THEME,
  type MantineColorsTuple,
} from "@mantine/core";

function statusColor(
  [a, b, , d, e, , g, h, i, j]: MantineColorsTuple,
  color: string,
): MantineColorsTuple {
  return [a, b, color, d, e, color, g, h, i, j];
}
export const theme = createTheme({
  fontFamily: 'Inter, "Segoe UI", "Microsoft YaHei", system-ui, sans-serif',
  primaryColor: "rose",
  primaryShade: 5,
  autoContrast: true,
  defaultRadius: "md",
  respectReducedMotion: true,
  components: {
    Paper: { defaultProps: { withBorder: true, radius: "md" } },
    Modal: {
      defaultProps: {
        centered: true,
        closeOnClickOutside: false,
        size: "lg",
        transitionProps: { duration: 180 },
      },
    },
    Button: { defaultProps: { size: "sm", radius: "md" } },
    Badge: {
      defaultProps: { variant: "light", radius: "sm", tt: "none", size: "lg" },
    },
  },
  colors: {
    green: statusColor(DEFAULT_THEME.colors.green, "#a6e3a1"),
    red: statusColor(DEFAULT_THEME.colors.red, "#f38ba8"),
    blue: statusColor(DEFAULT_THEME.colors.blue, "#89b4fa"),
    yellow: statusColor(DEFAULT_THEME.colors.yellow, "#f9e2af"),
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
