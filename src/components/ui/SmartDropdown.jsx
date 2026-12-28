import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import gsap from "gsap";
import { Check, ChevronDown, Search } from "lucide-react";
import { useMotion } from "../../utils/motionSystem";

/**
 * Reusable portal-positioned dropdown menu with smart upward/downward placement,
 * optional search filtering, Escape/outside-click dismissal, and GSAP transitions.
 */
export default function SmartDropdown({
  label,
  options = [],
  value,
  onChange,
  placeholder = "Select…",
  searchable = false,
  searchPlaceholder = "Filter options…",
  icon: Icon = null,
  align = "left",
  minWidth = 210,
  maxWidth = 320,
  disabled = false,
  className = "",
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [coords, setCoords] = useState({ top: 0, left: 0, width: minWidth, flipUp: false, ready: false });
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const searchInputRef = useRef(null);
  const listId = useId();
  const { prefersReducedMotion, intensity, getDuration } = useMotion("smart_dropdown");

  const selectedOption = useMemo(
    () => options.find((opt) => opt.id === value) || null,
    [options, value]
  );

  const filteredOptions = useMemo(() => {
    if (!searchable || !query.trim()) return options;
    const q = query.trim().toLowerCase();
    return options.filter(
      (opt) =>
        String(opt.label || "").toLowerCase().includes(q) ||
        String(opt.sublabel || "").toLowerCase().includes(q)
    );
  }, [options, searchable, query]);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;

    const rect = trigger.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;
    const gap = 6;

    const menuW = Math.min(vw - margin * 2, Math.max(minWidth, Math.min(maxWidth, Math.max(rect.width, menuRect.width || minWidth))));
    const menuH = Math.min(vh - margin * 2, menuRect.height || 260);

    let left = align === "right" ? rect.right - menuW : rect.left;
    left = Math.max(margin, Math.min(vw - menuW - margin, left));

    const spaceBelow = vh - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const flipUp = spaceBelow < menuH + gap && spaceAbove > spaceBelow;

    let top = flipUp ? rect.top - gap - menuH : rect.bottom + gap;
    top = Math.max(margin, Math.min(vh - menuH - margin, top));

    setCoords({ top, left, width: menuW, flipUp, ready: true });
  }, [align, minWidth, maxWidth]);

  useLayoutEffect(() => {
    if (!open) {
      setCoords((prev) => ({ ...prev, ready: false }));
      return;
    }
    updatePosition();
  }, [open, filteredOptions.length, updatePosition]);

  useLayoutEffect(() => {
    if (!open || !coords.ready || !menuRef.current) return;
    const el = menuRef.current;
    if (prefersReducedMotion || intensity === "minimal") {
      gsap.set(el, { autoAlpha: 1, y: 0 });
      return;
    }
    const dur = Math.max(0.14, Math.min(0.22, getDuration(175) / 1000));
    const fromY = coords.flipUp ? 6 : -6;
    const tween = gsap.fromTo(
      el,
      { autoAlpha: 0, y: fromY },
      { autoAlpha: 1, y: 0, duration: dur, ease: "power2.out", clearProps: "transform,opacity,visibility" }
    );
    return () => tween.kill();
  }, [open, coords.ready, coords.flipUp, prefersReducedMotion, intensity, getDuration]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return undefined;
    }
    if (searchable) {
      const id = window.requestAnimationFrame(() => searchInputRef.current?.focus());
      return () => window.cancelAnimationFrame(id);
    }
    return undefined;
  }, [open, searchable]);

  useEffect(() => {
    if (!open) return undefined;

    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const items = Array.from(menuRef.current?.querySelectorAll('[role="option"]:not([disabled])') || []);
        if (!items.length) return;
        e.preventDefault();
        const curIdx = items.indexOf(document.activeElement);
        const nextIdx =
          e.key === "ArrowDown"
            ? curIdx < 0 ? 0 : (curIdx + 1) % items.length
            : curIdx <= 0 ? items.length - 1 : curIdx - 1;
        items[nextIdx]?.focus();
      }
    };

    const onPointerDown = (e) => {
      if (menuRef.current?.contains(e.target) || triggerRef.current?.contains(e.target)) return;
      setOpen(false);
    };

    const onViewportChange = () => updatePosition();

    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("resize", onViewportChange, { passive: true });
    window.addEventListener("scroll", onViewportChange, true);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange);
    };
  }, [open, updatePosition]);

  return (
    <div className={`relative inline-block ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => !disabled && setOpen((v) => !v)}
        className={`inline-flex cursor-pointer items-center gap-2 rounded-[9px] border px-2.5 py-1.5 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-[#2EA09E]/75 focus-visible:outline-none ${
          open
            ? "border-[#2EA09E]/75 bg-[#162834] text-[#E6EDF3]"
            : "border-[#232D3A] bg-[#0B0F14]/80 text-[#8B949E] hover:border-[#2EA09E] hover:bg-[#132939]/75 hover:text-[#E6EDF3]"
        } disabled:cursor-not-allowed disabled:opacity-50`}
      >
        {Icon && <Icon className="h-3.5 w-3.5 shrink-0 text-[#6E7681]" />}
        {label && <span className="text-[11px] font-medium text-[#6E7681]">{label}:</span>}
        <span className="max-w-[160px] truncate font-semibold text-[#E6EDF3]">
          {selectedOption?.label || placeholder}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[#6E7681] transition-transform duration-150 ${
            open ? "rotate-180 text-cyan-300" : ""
          }`}
        />
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            id={listId}
            role="listbox"
            style={{
              position: "fixed",
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              width: `${coords.width}px`,
              zIndex: 170,
              visibility: coords.ready ? "visible" : "hidden",
            }}
            className="mo-glass-level-2 overflow-hidden rounded-[12px] border border-[#2EA09E]/80 bg-[#11161D]/95 shadow-[0_18px_42px_rgba(2,8,14,0.72)]"
          >
            {searchable && (
              <div className="border-b border-[#232D3A]/70 p-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#6E7681]" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={searchPlaceholder}
                    className="w-full rounded-[8px] border border-[#232D3A] bg-[#0B0F14]/85 py-1.5 pr-2.5 pl-8 text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus:border-cyan-400/50 focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div className="max-h-64 space-y-0.5 overflow-y-auto p-1.5">
              {filteredOptions.length === 0 ? (
                <div className="px-3 py-3 text-center text-xs text-[#6E7681]">
                  No matching options
                </div>
              ) : (
                filteredOptions.map((opt) => {
                  const selected = opt.id === value;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="option"
                      disabled={Boolean(opt.disabled)}
                      aria-selected={selected}
                      onClick={() => {
                        if (opt.disabled) return;
                        onChange?.(opt.id);
                        setOpen(false);
                        triggerRef.current?.focus();
                      }}
                      className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[8px] px-2.5 py-2 text-left text-xs transition-colors focus-visible:ring-2 focus-visible:ring-[#2EA09E]/75 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent disabled:hover:text-[#8B949E] ${
                        selected
                          ? "bg-[#162C33] font-semibold text-[#E6EDF3] ring-1 ring-[#2EA09E]/60"
                          : "text-[#8B949E] hover:bg-[#171E27]/85 hover:text-[#E6EDF3]"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate">{opt.label}</div>
                        {opt.sublabel && (
                          <div className="mo-code truncate text-[10.5px] text-[#6E7681]">
                            {opt.sublabel}
                          </div>
                        )}
                      </div>
                      {opt.meta && (
                        <span className="shrink-0 text-[10.5px] text-[#6E7681]">
                          {opt.meta}
                        </span>
                      )}
                      {selected && <Check className="h-3.5 w-3.5 shrink-0 text-teal-300" />}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.fullscreenElement || document.body
        )}
    </div>
  );
}
