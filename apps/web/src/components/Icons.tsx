import type { SVGProps } from 'react';

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'width' | 'height'> {
  size?: number;
}

function SvgIcon({ size = 16, children, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

export function SubtextMarkIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M2 5.5L8 2.5L14 5.5L8 8.5L2 5.5Z" />
      <path d="M2 10.5L8 13.5L14 10.5" />
    </SvgIcon>
  );
}

export function SpacesIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M2.5 7.5L8 2.5l5.5 5v5.5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V7.5z" />
    </SvgIcon>
  );
}

export function GraphIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <circle cx="4" cy="4" r="1.75" />
      <circle cx="12" cy="4" r="1.75" />
      <circle cx="8" cy="12" r="1.75" />
      <path d="M5.5 5l1.75 5.25M10.5 5L8.75 10.25M5.75 4h4.5" />
    </SvgIcon>
  );
}

export function TimelineIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M3 4h10M3 8h6M3 12h10" />
      <circle cx="11.5" cy="8" r="1.5" />
    </SvgIcon>
  );
}

export function CastIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <circle cx="6.25" cy="5.5" r="2.25" />
      <path d="M2.25 13c0-2 1.8-3.25 4-3.25s4 1.25 4 3.25" />
      <circle cx="11.5" cy="6" r="1.5" />
      <path d="M11.5 9.5c1.5 0 2.5.85 2.5 2.5" />
    </SvgIcon>
  );
}

export function SubtextLayersIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M2.5 5.5L8 2.5l5.5 3L8 8.5l-5.5-3z" />
      <path d="M2.5 9.5L8 12.5l5.5-3" />
    </SvgIcon>
  );
}

export function SettingsIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      {/* Drawn on a 24 grid; the stroke is scaled back to the 1.5 of the other icons. */}
      <g transform="scale(0.6667)" strokeWidth={2.25}>
        <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
        <circle cx="12" cy="12" r="3" />
      </g>
    </SvgIcon>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <circle cx="7" cy="7" r="4.25" />
      <path d="M10.25 10.25L13.5 13.5" />
    </SvgIcon>
  );
}

export function LockIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <rect x="3.5" y="7.5" width="9" height="6" rx="1.5" />
      <path d="M5.5 7.5V5.5a2.5 2.5 0 0 1 5 0v2" />
    </SvgIcon>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M8 3.25v9.5M3.25 8h9.5" />
    </SvgIcon>
  );
}

export function ArrowRightIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M3 8h10M9 4l4 4-4 4" />
    </SvgIcon>
  );
}

export function EyeIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M1.75 8s2.25-4 6.25-4 6.25 4 6.25 4-2.25 4-6.25 4-6.25-4-6.25-4z" />
      <circle cx="8" cy="8" r="1.75" />
    </SvgIcon>
  );
}

export function EyeOffIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M2.25 2.25l11.5 11.5" />
      <path d="M6.4 4.2A6.5 6.5 0 0 1 8 4c4 0 6.25 4 6.25 4a11.3 11.3 0 0 1-2.1 2.55" />
      <path d="M9.75 11.75A6.6 6.6 0 0 1 8 12c-4 0-6.25-4-6.25-4a11.2 11.2 0 0 1 2.6-2.9" />
    </SvgIcon>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M3.25 8.25l3 3 6.5-6.5" />
    </SvgIcon>
  );
}

export function AlertCircleIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 5v3.5M8 10.75h.01" />
    </SvgIcon>
  );
}

export function ChevronDownIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M4.5 6.5L8 10l3.5-3.5" />
    </SvgIcon>
  );
}

export function LogOutIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M6 13.5H3.5a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1H6" />
      <path d="M10.5 11l3-3-3-3M13.5 8H6" />
    </SvgIcon>
  );
}

export function RefreshIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M3 8a5 5 0 1 1 1.5 3.55" />
      <path d="M3 4.5V8h3.5" />
    </SvgIcon>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M4 4l8 8M12 4l-8 8" />
    </SvgIcon>
  );
}

export function MoreIcon(props: IconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" strokeWidth={2.5} />
    </SvgIcon>
  );
}
