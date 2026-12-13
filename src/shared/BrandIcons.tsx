import React from 'react';
import type { AiProvider } from './types';

export interface BrandIconProps {
  size?: number;
  className?: string;
  style?: React.CSSProperties;
  /** Render the provider's official brand colors instead of monochrome `currentColor`. */
  colored?: boolean;
  /** Accepted for drop-in compatibility with Lucide icon component slots. */
  strokeWidth?: number;
}

/**
 * Official GitHub Octocat mark rendered with `currentColor` so it inherits
 * dark/light button, badge, and heading tokens cleanly.
 */
export const GitHubIcon: React.FC<BrandIconProps> = ({ size = 14, className, style }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
    className={className}
    style={{ flexShrink: 0, display: 'inline-block', verticalAlign: 'middle', ...style }}
  >
    <path d="M12 1.27a11 11 0 0 0-3.48 21.46c.55.09.73-.24.73-.53v-1.85c-3.03.66-3.67-1.45-3.67-1.45-.5-1.26-1.21-1.6-1.21-1.6-.99-.68.07-.66.07-.66 1.09.08 1.67 1.12 1.67 1.12.97 1.66 2.54 1.18 3.16.9.1-.7.38-1.18.69-1.45-2.42-.27-4.96-1.21-4.96-5.38 0-1.19.42-2.16 1.12-2.92-.11-.28-.49-1.39.11-2.89 0 0 .92-.29 3 1.12a10.45 10.45 0 0 1 5.46 0c2.08-1.41 3-1.12 3-1.12.6 1.5.22 2.61.11 2.89.7.76 1.12 1.73 1.12 2.92 0 4.18-2.55 5.1-4.98 5.37.39.34.74 1.01.74 2.04v3.02c0 .29.19.63.74.53A11 11 0 0 0 12 1.27Z" />
  </svg>
);

/**
 * Official Linear circular diagonal-stripes mark rendered with `currentColor`.
 */
export const LinearIcon: React.FC<BrandIconProps> = ({ size = 14, className, style }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 100 100"
    fill="currentColor"
    aria-hidden="true"
    className={className}
    style={{ flexShrink: 0, display: 'inline-block', verticalAlign: 'middle', ...style }}
  >
    <path d="M1.22541 61.5228c-.2225-.9485.90748-1.5459 1.59638-.857L39.3342 97.1782c.6889.6889.0915 1.8189-.857 1.5964C20.0515 94.4522 5.54779 79.9485 1.22541 61.5228ZM.00189135 46.8891c-.01764375.2833.08887215.5599.28957165.7606L52.3503 99.7085c.2007.2007.4773.3075.7606.2896 2.3692-.1476 4.6938-.46 6.9624-.9259.7645-.157 1.0301-1.0963.4782-1.6481L2.57595 39.4485c-.55186-.5519-1.49117-.2863-1.648174.4782-.465915 2.2686-.77832 4.5932-.92588465 6.9624ZM4.21093 29.7054c-.16649.3738-.08169.8106.20765 1.1l64.77602 64.776c.2894.2894.7262.3742 1.1.2077 1.7861-.7956 3.5171-1.6927 5.1855-2.684.5521-.328.6373-1.0867.1832-1.5407L8.43566 24.3367c-.45409-.4541-1.21271-.3689-1.54074.1832-.99132 1.6684-1.88843 3.3994-2.68399 5.1855ZM12.6587 18.074c-.3701-.3701-.393-.9637-.0443-1.3541C21.7795 6.45931 35.1114 0 49.9519 0 77.5927 0 100 22.4073 100 50.0481c0 14.8405-6.4593 28.1724-16.7199 37.3375-.3903.3487-.984.3258-1.3542-.0443L12.6587 18.074Z" />
  </svg>
);

/**
 * Official Anthropic geometric "A\" mark (`currentColor`, or terracotta `#D97757` when `colored`).
 */
export const AnthropicIcon: React.FC<BrandIconProps> = ({
  size = 14,
  className,
  style,
  colored = false,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill={colored ? '#D97757' : 'currentColor'}
    aria-hidden="true"
    className={className}
    style={{ flexShrink: 0, display: 'inline-block', verticalAlign: 'middle', ...style }}
  >
    <path d="M17.304 3.541h-3.672l6.696 16.918H24Zm-10.608 0L0 20.459h3.744l1.37-3.553h7.005l1.369 3.553h3.744L10.536 3.541Zm-.371 10.223L8.616 7.82l2.291 5.945Z" />
  </svg>
);

/**
 * Official Mistral pixel-grid "M" mark (`currentColor`, or the 5-stripe yellow-to-red palette when `colored`).
 */
export const MistralIcon: React.FC<BrandIconProps> = ({
  size = 14,
  className,
  style,
  colored = false,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill={colored ? undefined : 'currentColor'}
    aria-hidden="true"
    className={className}
    style={{ flexShrink: 0, display: 'inline-block', verticalAlign: 'middle', ...style }}
  >
    <rect x="4.5" y="4.5" width="3" height="3" fill={colored ? '#FFD800' : undefined} />
    <rect x="16.5" y="4.5" width="3" height="3" fill={colored ? '#FFD800' : undefined} />
    <rect x="4.5" y="7.5" width="6" height="3" fill={colored ? '#FFAF00' : undefined} />
    <rect x="13.5" y="7.5" width="6" height="3" fill={colored ? '#FFAF00' : undefined} />
    <rect x="4.5" y="10.5" width="15" height="3" fill={colored ? '#FF8205' : undefined} />
    <rect x="4.5" y="13.5" width="3" height="3" fill={colored ? '#FA500F' : undefined} />
    <rect x="10.5" y="13.5" width="3" height="3" fill={colored ? '#FA500F' : undefined} />
    <rect x="16.5" y="13.5" width="3" height="3" fill={colored ? '#FA500F' : undefined} />
    <rect x="1.5" y="16.5" width="9" height="3" fill={colored ? '#E10500' : undefined} />
    <rect x="13.5" y="16.5" width="9" height="3" fill={colored ? '#E10500' : undefined} />
  </svg>
);

/**
 * Official OpenAI hexagonal blossom mark (`currentColor`, or emerald `#10A37F` when `colored`).
 */
export const OpenAiIcon: React.FC<BrandIconProps> = ({
  size = 14,
  className,
  style,
  colored = false,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill={colored ? '#10A37F' : 'currentColor'}
    aria-hidden="true"
    className={className}
    style={{ flexShrink: 0, display: 'inline-block', verticalAlign: 'middle', ...style }}
  >
    <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365 2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z" />
  </svg>
);

/**
 * Clean endpoint/server mark for custom OpenAI-compatible gateways (`#38BDF8` when `colored`).
 */
export const CustomProviderIcon: React.FC<BrandIconProps> = ({
  size = 14,
  className,
  style,
  colored = false,
}) => {
  const strokeColor = colored ? '#38BDF8' : 'currentColor';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={strokeColor}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      style={{ flexShrink: 0, display: 'inline-block', verticalAlign: 'middle', ...style }}
    >
      <rect x="3" y="4" width="18" height="7" rx="2" />
      <rect x="3" y="13" width="18" height="7" rx="2" />
      <circle cx="7" cy="7.5" r="0.8" fill={strokeColor} stroke="none" />
      <circle cx="7" cy="16.5" r="0.8" fill={strokeColor} stroke="none" />
    </svg>
  );
};

export const AiProviderIcon: React.FC<BrandIconProps & { provider: AiProvider }> = ({
  provider,
  ...rest
}) => {
  switch (provider) {
    case 'anthropic':
      return <AnthropicIcon {...rest} />;
    case 'mistral':
      return <MistralIcon {...rest} />;
    case 'openai':
      return <OpenAiIcon {...rest} />;
    case 'custom':
    default:
      return <CustomProviderIcon {...rest} />;
  }
};
