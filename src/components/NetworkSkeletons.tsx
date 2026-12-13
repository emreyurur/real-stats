"use client";

import React from "react";

export function ExchangeStatsSkeleton() {
  return (
    <div className="space-y-6 animate-pulse">
      {/* 6 KPI Skeleton Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <div className="h-3 w-28 bg-[#181B2A] rounded" />
              <div className="h-3 w-16 bg-[#181B2A] rounded" />
            </div>
            <div className="h-7 w-36 bg-[#1E2235] rounded" />
            <div className="h-1.5 w-full bg-[#181B2A] rounded-full" />
            <div className="flex justify-between">
              <div className="h-2.5 w-20 bg-[#151826] rounded" />
              <div className="h-2.5 w-20 bg-[#151826] rounded" />
            </div>
          </div>
        ))}
      </section>

      {/* Markets Table Skeleton */}
      <section className="bg-[#0C0D16] border border-[#222536] rounded-xl overflow-hidden">
        <div className="p-4 border-b border-[#1C1E2A] flex items-center justify-between">
          <div className="h-4 w-44 bg-[#1E2235] rounded" />
          <div className="h-3 w-24 bg-[#181B2A] rounded" />
        </div>
        <div className="divide-y divide-[#161926] p-4 space-y-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="flex items-center justify-between gap-4 pt-2 first:pt-0"
            >
              <div className="flex items-center gap-2.5">
                <div className="h-6 w-6 rounded-full bg-[#1E2235]" />
                <div className="h-3.5 w-24 bg-[#1E2235] rounded" />
              </div>
              <div className="h-3.5 w-20 bg-[#181B2A] rounded" />
              <div className="h-3.5 w-16 bg-[#181B2A] rounded hidden sm:block" />
              <div className="h-3.5 w-24 bg-[#181B2A] rounded hidden md:block" />
              <div className="h-3.5 w-20 bg-[#181B2A] rounded" />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export function PortfolioSkeleton() {
  return (
    <div className="space-y-6 animate-pulse">
      {/* Profile Identity Bar */}
      <section className="bg-[#0C0D16] border border-[#222536] rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="h-10 w-10 rounded-xl bg-[#1E2235]" />
          <div className="space-y-2">
            <div className="h-4 w-52 bg-[#1E2235] rounded" />
            <div className="h-3 w-36 bg-[#181B2A] rounded" />
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="h-14 w-44 bg-[#141726] border border-[#222536] rounded-xl" />
          <div className="h-14 w-44 bg-[#141726] border border-[#222536] rounded-xl" />
        </div>
      </section>

      {/* 6 Portfolio KPI Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-3"
          >
            <div className="flex justify-between">
              <div className="h-3 w-24 bg-[#181B2A] rounded" />
              <div className="h-3 w-14 bg-[#181B2A] rounded" />
            </div>
            <div className="h-7 w-32 bg-[#1E2235] rounded" />
            <div className="h-3 w-28 bg-[#151826] rounded" />
          </div>
        ))}
      </section>
    </div>
  );
}

export function WhaleTapeSkeleton() {
  return (
    <div className="space-y-5 animate-pulse">
      {/* Control Strip */}
      <section className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-5 w-48 bg-[#1E2235] rounded" />
            <div className="h-5 w-24 bg-[#181B2A] rounded" />
          </div>
          <div className="flex gap-2">
            <div className="h-7 w-24 bg-[#181B2A] rounded-lg" />
            <div className="h-7 w-24 bg-[#181B2A] rounded-lg" />
          </div>
        </div>
        <div className="flex gap-2 pt-2 border-t border-[#1D2030]">
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className="h-7 w-14 bg-[#151826] rounded-md" />
          ))}
        </div>
      </section>

      {/* 4 KPI Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-2.5"
          >
            <div className="h-3 w-28 bg-[#181B2A] rounded" />
            <div className="h-6 w-24 bg-[#1E2235] rounded" />
            <div className="h-2.5 w-full bg-[#151826] rounded" />
          </div>
        ))}
      </section>

      {/* Two-column Tape + Right Rail */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-3">
          <div className="h-4 w-40 bg-[#1E2235] rounded" />
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="flex items-center justify-between gap-4 py-2 border-b border-[#151825]"
            >
              <div className="flex items-center gap-2">
                <div className="h-5 w-5 rounded-full bg-[#1E2235]" />
                <div className="h-3.5 w-20 bg-[#1E2235] rounded" />
              </div>
              <div className="h-4 w-14 bg-[#181B2A] rounded" />
              <div className="h-3.5 w-20 bg-[#1E2235] rounded" />
              <div className="h-3.5 w-24 bg-[#181B2A] rounded hidden sm:block" />
              <div className="h-3 w-12 bg-[#151826] rounded" />
            </div>
          ))}
        </div>
        <div className="lg:col-span-4 space-y-4">
          <div className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-3">
            <div className="h-4 w-36 bg-[#1E2235] rounded" />
            {Array.from({ length: 5 }).map((_, i) => (
              <div
                key={i}
                className="h-12 w-full bg-[#12141F] border border-[#1B1E2D] rounded-lg"
              />
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}

export function SmartMoneySkeleton() {
  return (
    <div className="space-y-5 animate-pulse">
      {/* Top Control Header */}
      <section className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-2">
          <div className="h-5 w-64 bg-[#1E2235] rounded" />
          <div className="h-3 w-80 max-w-full bg-[#151826] rounded" />
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="h-8 w-40 bg-[#181B2A] rounded-lg" />
          <div className="h-8 w-36 bg-[#181B2A] rounded-lg" />
        </div>
      </section>

      {/* 4 KPI Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-2.5"
          >
            <div className="h-3 w-28 bg-[#181B2A] rounded" />
            <div className="h-7 w-28 bg-[#1E2235] rounded" />
            <div className="h-2 w-full bg-[#151826] rounded-full" />
          </div>
        ))}
      </section>

      {/* Chart + Market Heatmap Cards */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-5 bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-3">
          <div className="h-4 w-44 bg-[#1E2235] rounded" />
          <div className="h-64 w-full bg-[#111320] rounded-lg" />
        </div>
        <div className="xl:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="bg-[#0C0D16] border border-[#222536] rounded-xl p-4 space-y-3"
            >
              <div className="flex justify-between">
                <div className="h-4 w-24 bg-[#1E2235] rounded" />
                <div className="h-4 w-20 bg-[#181B2A] rounded" />
              </div>
              <div className="h-2 w-full bg-[#181B2A] rounded-full" />
              <div className="flex justify-between">
                <div className="h-3 w-20 bg-[#151826] rounded" />
                <div className="h-3 w-20 bg-[#151826] rounded" />
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
