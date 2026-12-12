"use client";

import React from "react";

export function RealEmblemMark({
  size = 44,
  className = "",
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 21.4 21.4"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="REAL Emblem"
    >
      <path
        d="M13.0019 0.605469C16.1534 0.605469 18.7082 3.16028 18.7082 6.3118C18.7082 7.88755 17.4308 9.16496 15.8551 9.16496C14.2793 9.16496 13.0019 7.88755 13.0019 6.3118C13.0019 5.55509 12.7013 4.82938 12.1662 4.2943C11.6312 3.75923 10.9054 3.45863 10.1487 3.45863C9.39203 3.45863 8.66631 3.75923 8.13124 4.2943C7.83505 4.5905 7.6107 4.94511 7.46942 5.33105C7.46292 5.34881 7.4461 5.36074 7.42719 5.36074C7.3996 5.36074 7.37864 5.3358 7.38346 5.30863C7.85752 2.6355 10.1926 0.605469 13.0019 0.605469Z"
        fill="currentColor"
      />
      <path
        d="M20.7639 13.0351C20.7639 16.1866 18.2091 18.7414 15.0576 18.7414C13.4818 18.7414 12.2044 17.464 12.2044 15.8883C12.2044 14.3125 13.4818 13.0351 15.0576 13.0351C15.8143 13.0351 16.54 12.7345 17.0751 12.1994C17.6101 11.6643 17.9107 10.9386 17.9107 10.1819C17.9107 9.42522 17.6101 8.69951 17.0751 8.16444C16.7789 7.86825 16.4242 7.6439 16.0383 7.50262C16.0205 7.49612 16.0086 7.4793 16.0086 7.46039C16.0086 7.4328 16.0336 7.41184 16.0607 7.41665C18.7339 7.89072 20.7639 10.2258 20.7639 13.0351Z"
        fill="currentColor"
      />
      <path
        d="M8.33421 20.7971C5.18269 20.7971 2.62788 18.2423 2.62788 15.0907C2.62788 13.515 3.90529 12.2376 5.48105 12.2376C7.0568 12.2376 8.33421 13.515 8.33421 15.0907C8.33421 15.8474 8.63481 16.5732 9.16988 17.1082C9.70495 17.6433 10.4307 17.9439 11.1874 17.9439C11.9441 17.9439 12.6698 17.6433 13.2049 17.1082C13.5011 16.812 13.7254 16.4574 13.8667 16.0715C13.8732 16.0537 13.89 16.0418 13.9089 16.0418C13.9365 16.0418 13.9575 16.0667 13.9526 16.0939C13.4786 18.767 11.1435 20.7971 8.33421 20.7971Z"
        fill="currentColor"
      />
      <path
        d="M0.572266 8.3674C0.572265 5.21588 3.12707 2.66107 6.27859 2.66107C7.85435 2.66107 9.13176 3.93848 9.13176 5.51424C9.13176 7.09 7.85435 8.3674 6.27859 8.3674C5.52189 8.3674 4.79617 8.668 4.2611 9.20307C3.72603 9.73814 3.42543 10.4639 3.42543 11.2206C3.42543 11.9773 3.72603 12.703 4.2611 13.2381C4.55729 13.5342 4.9119 13.7586 5.29785 13.8999C5.31561 13.9064 5.32754 13.9232 5.32754 13.9421C5.32754 13.9697 5.3026 13.9907 5.27543 13.9858C2.60229 13.5118 0.572266 11.1767 0.572266 8.3674Z"
        fill="currentColor"
      />
    </svg>
  );
}

export default function RealSplashLoader({
  title = "Syncing REAL Mainnet",
  subtitle = "Fetching live orderbooks, volume rankings & protocol telemetry...",
  compact = false,
}: {
  title?: string;
  subtitle?: string;
  compact?: boolean;
}) {
  return (
    <div
      className={`w-full flex flex-col items-center justify-center text-center select-none ${
        compact ? "py-16" : "min-h-[62vh] py-20"
      }`}
    >
      <div className="relative flex items-center justify-center mb-6">
        {/* Soft ambient radial glow */}
        <div className="absolute h-28 w-28 rounded-full bg-[#356BF8]/15 blur-2xl real-ring-pulse" />

        {/* Subtle spinning orbital ring */}
        <div
          className="h-20 w-20 rounded-full p-[1.5px] real-emblem-spin-slow"
          style={{
            background:
              "conic-gradient(from 0deg, rgba(53,107,248,0.85), rgba(37,229,141,0.55), rgba(255,255,255,0.06) 65%, rgba(53,107,248,0.85))",
          }}
        >
          <div className="h-full w-full rounded-full bg-[#070811]" />
        </div>

        {/* Official rotating 4-petal REAL emblem */}
        <div className="absolute inset-0 flex items-center justify-center">
          <RealEmblemMark
            size={36}
            className="text-white real-emblem-spin drop-shadow-[0_0_12px_rgba(255,255,255,0.35)]"
          />
        </div>
      </div>

      <div className="flex items-center gap-2 text-sm font-semibold text-white tracking-tight">
        <span>{title}</span>
        <span className="inline-flex h-1.5 w-1.5 rounded-full bg-[#25E58D] animate-pulse" />
      </div>
      <p className="text-xs text-[#8B8D9C] mt-1.5 max-w-sm px-4">{subtitle}</p>
    </div>
  );
}
