import type { SVGProps } from "react";

export type UiIconName =
  | "FolderTree"
  | "GitCompare"
  | "List"
  | "ChevronsDownUp"
  | "RefreshCw"
  | "FileCode"
  | "FileJson"
  | "FileText"
  | "FileImage"
  | "File"
  | "FilePlus"
  | "FolderPlus"
  | "Undo2"
  | "Pencil"
  | "Trash2"
  | "Plus"
  | "Minus"
  | "Search"
  | "ChevronRight"
  | "ChevronDown"
  | "ChevronUp"
  | "Folder"
  | "FolderOpen"
  | "PanelLeft"
  | "Space"
  | "X"
  | "Check"
  | "Copy"
  | "ExternalLink"
  | "Save"
  | "WrapText"
  | "Code2";

const svgBase: SVGProps<SVGSVGElement> = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.85,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
};

export function FolderTreeSvg({ className }: { className?: string }) {
  return (
    <svg {...svgBase} className={className}>
      <path d="M20 10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2.5a1 1 0 0 1-.8-.4l-.9-1.2A1 1 0 0 0 15 3h-2a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1Z" />
      <path d="M20 21a1 1 0 0 0 1-1v-3a1 1 0 0 0-1-1h-2.9a1 1 0 0 1-.88-.55l-.42-.85a1 1 0 0 0-.92-.6H13a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1Z" />
      <path d="M3 5a2 2 0 0 0 2 2h3" />
      <path d="M3 3v13a2 2 0 0 0 2 2h3" />
    </svg>
  );
}

export function UiIcon({ name, className }: { name: UiIconName; className?: string }) {
  switch (name) {
    case "FolderTree":
      return <FolderTreeSvg className={className} />;
    case "GitCompare":
      return (
        <svg {...svgBase} className={className}>
          <circle cx="18" cy="18" r="3" />
          <circle cx="6" cy="6" r="3" />
          <path d="M13 6h3a2 2 0 0 1 2 2v7" />
          <path d="M11 18H8a2 2 0 0 1-2-2V9" />
        </svg>
      );
    case "List":
      return (
        <svg {...svgBase} className={className}>
          <path d="M3 6h.01M8 6h13M3 12h.01M8 12h13M3 18h.01M8 18h13" />
        </svg>
      );
    case "ChevronsDownUp":
      return (
        <svg {...svgBase} className={className}>
          <path d="m7 20 5-5 5 5" />
          <path d="m7 4 5 5 5-5" />
        </svg>
      );
    case "RefreshCw":
      return (
        <svg {...svgBase} className={className}>
          <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
          <path d="M21 3v5h-5" />
          <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
          <path d="M8 16H3v5" />
        </svg>
      );
    case "FileCode":
      return (
        <svg {...svgBase} className={className}>
          <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
          <path d="M14 2v4a2 2 0 0 0 2 2h4" />
          <path d="m10 13-2 2 2 2" />
          <path d="m14 17 2-2-2-2" />
        </svg>
      );
    case "FileJson":
      return (
        <svg {...svgBase} className={className}>
          <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
          <path d="M14 2v4a2 2 0 0 0 2 2h4" />
          <path d="M10 12a1 1 0 0 0-1 1v1a1 1 0 0 1-1 1 1 1 0 0 1 1 1v1a1 1 0 0 0 1 1" />
          <path d="M14 18a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1 1 1 0 0 1-1-1v-1a1 1 0 0 0-1-1" />
        </svg>
      );
    case "FileText":
      return (
        <svg {...svgBase} className={className}>
          <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
          <path d="M14 2v4a2 2 0 0 0 2 2h4" />
          <path d="M10 9H8M16 13H8M16 17H8" />
        </svg>
      );
    case "FileImage":
      return (
        <svg {...svgBase} className={className}>
          <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
          <path d="M14 2v4a2 2 0 0 0 2 2h4" />
          <circle cx="10" cy="12" r="2" />
          <path d="m20 17-1.296-1.296a2.41 2.41 0 0 0-3.408 0L9 22" />
        </svg>
      );
    case "File":
      return (
        <svg {...svgBase} className={className}>
          <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
          <path d="M14 2v4a2 2 0 0 0 2 2h4" />
        </svg>
      );
    case "FilePlus":
      return (
        <svg {...svgBase} className={className}>
          <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
          <path d="M14 2v4a2 2 0 0 0 2 2h4" />
          <path d="M9 15h6M12 18v-6" />
        </svg>
      );
    case "FolderPlus":
      return (
        <svg {...svgBase} className={className}>
          <path d="M12 10v6M9 13h6" />
          <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
        </svg>
      );
    case "Undo2":
      return (
        <svg {...svgBase} className={className}>
          <path d="M9 14 4 9l5-5" />
          <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11" />
        </svg>
      );
    case "Pencil":
      return (
        <svg {...svgBase} className={className}>
          <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
        </svg>
      );
    case "Trash2":
      return (
        <svg {...svgBase} className={className}>
          <path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
          <path d="M10 11v6M14 11v6" />
        </svg>
      );
    case "Plus":
      return (
        <svg {...svgBase} className={className}>
          <path d="M5 12h14M12 5v14" />
        </svg>
      );
    case "Minus":
      return (
        <svg {...svgBase} className={className}>
          <path d="M5 12h14" />
        </svg>
      );
    case "Search":
      return (
        <svg {...svgBase} className={className}>
          <circle cx="11" cy="11" r="8" />
          <path d="m21 21-4.3-4.3" />
        </svg>
      );
    case "ChevronRight":
      return (
        <svg {...svgBase} className={className}>
          <path d="m9 18 6-6-6-6" />
        </svg>
      );
    case "ChevronDown":
      return (
        <svg {...svgBase} className={className}>
          <path d="m6 9 6 6 6-6" />
        </svg>
      );
    case "ChevronUp":
      return (
        <svg {...svgBase} className={className}>
          <path d="m18 15-6-6-6 6" />
        </svg>
      );
    case "Folder":
      return (
        <svg {...svgBase} className={className}>
          <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
        </svg>
      );
    case "FolderOpen":
      return (
        <svg {...svgBase} className={className}>
          <path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2" />
        </svg>
      );
    case "PanelLeft":
      return (
        <svg {...svgBase} className={className}>
          <rect width="18" height="18" x="3" y="3" rx="2" />
          <path d="M9 3v18" />
        </svg>
      );
    case "Space":
      return (
        <svg {...svgBase} className={className}>
          <path d="M22 17v1c0 .5-.5 1-1 1H3c-.5 0-1-.5-1-1v-1" />
        </svg>
      );
    case "X":
      return (
        <svg {...svgBase} className={className}>
          <path d="M18 6 6 18M6 6l12 12" />
        </svg>
      );
    case "Check":
      return (
        <svg {...svgBase} className={className}>
          <path d="M20 6 9 17l-5-5" />
        </svg>
      );
    case "Copy":
      return (
        <svg {...svgBase} className={className}>
          <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
          <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
        </svg>
      );
    case "ExternalLink":
      return (
        <svg {...svgBase} className={className}>
          <path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
        </svg>
      );
    case "Save":
      return (
        <svg {...svgBase} className={className}>
          <path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />
          <path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7" />
          <path d="M7 3v4a1 1 0 0 0 1 1h7" />
        </svg>
      );
    case "WrapText":
      return (
        <svg {...svgBase} className={className}>
          <line x1="3" x2="21" y1="6" y2="6" />
          <path d="M3 12h15a3 3 0 1 1 0 6h-4" />
          <polyline points="16 16 14 18 16 20" />
          <line x1="3" x2="10" y1="18" y2="18" />
        </svg>
      );
    case "Code2":
      return (
        <svg {...svgBase} className={className}>
          <path d="m18 16 4-4-4-4" />
          <path d="m6 8-4 4 4 4" />
          <path d="m14.5 4-5 16" />
        </svg>
      );
  }
}
