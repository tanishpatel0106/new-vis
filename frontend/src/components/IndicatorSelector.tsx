import React, { useState, useRef, useEffect, useMemo } from 'react'
import { INDICATOR_CATEGORIES, INDICATORS, getIndicatorById, type IndicatorDef } from '../utils/indicatorRegistry'
import type { IndicatorInstance } from '../types'

interface Props {
  selected: IndicatorInstance[]
  onChange: (indicators: IndicatorInstance[]) => void
}

function instanceLabel(inst: IndicatorInstance, def?: IndicatorDef): string {
  const d = def ?? getIndicatorById(inst.id)
  if (!d) return inst.id
  const paramVals = d.params.map(p => inst.params[p.name] ?? p.default)
  if (paramVals.length === 0) return d.shortName
  return `${d.shortName}(${paramVals.join(',')})`
}

export function IndicatorSelector({ selected, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [expandedCats, setExpandedCats] = useState<Set<string>>(
    new Set(INDICATOR_CATEGORIES.map(c => c.id)),
  )
  const [hoveredRow, setHoveredRow] = useState<string | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  const toggleCat = (catId: string) => {
    setExpandedCats(prev => {
      const next = new Set(prev)
      if (next.has(catId)) next.delete(catId)
      else next.add(catId)
      return next
    })
  }

  const handleAdd = (def: IndicatorDef) => {
    const params: Record<string, number> = {}
    def.params.forEach(p => { params[p.name] = p.default })
    const key = `${def.id}_${Date.now()}`
    onChange([...selected, { key, id: def.id, params, color: def.color }])
  }

  const handleRemove = (key: string) => {
    onChange(selected.filter(i => i.key !== key))
  }

  const handleParamChange = (key: string, paramName: string, value: number) => {
    onChange(selected.map(i =>
      i.key === key ? { ...i, params: { ...i.params, [paramName]: value } } : i,
    ))
  }

  const lowerSearch = search.toLowerCase()
  const filteredIndicators = lowerSearch
    ? INDICATORS.filter(ind =>
        ind.name.toLowerCase().includes(lowerSearch) ||
        ind.shortName.toLowerCase().includes(lowerSearch) ||
        ind.id.toLowerCase().includes(lowerSearch) ||
        ind.description.toLowerCase().includes(lowerSearch),
      )
    : INDICATORS

  const activeCountById = useMemo(() => {
    const counts: Record<string, number> = {}
    selected.forEach(inst => { counts[inst.id] = (counts[inst.id] ?? 0) + 1 })
    return counts
  }, [selected])

  const activeCount = selected.length

  return (
    <div className="relative inline-block" ref={panelRef}>
      <button
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 px-2 py-0.5 text-xs cursor-pointer rounded bg-surface border border-border text-gray-400 hover:text-gray-200 transition-colors"
      >
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
          <path d="M1 9h3M5 9h6M1 6h6M9 6h2M1 3h2M5 3h6" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        </svg>
        Indicators
        {activeCount > 0 && (
          <span className="text-[9px] text-cyan-400 px-1">({activeCount})</span>
        )}
      </button>

      {open && (
        <div
          className="absolute right-0 top-full z-[100] flex flex-col mt-1 rounded-md border border-border shadow-2xl"
          style={{
            width: 520,
            maxHeight: '75vh',
            minHeight: 420,
            background: '#111827',
          }}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-3 py-2 border-b border-border shrink-0">
            <span className="text-sm font-semibold text-gray-200">Indicators</span>
            {activeCount > 0 && (
              <button
                className="text-xs text-red-400 cursor-pointer bg-transparent border-0 px-1.5 py-0.5 hover:text-red-300"
                onClick={() => onChange([])}
              >
                Clear All ({activeCount})
              </button>
            )}
          </div>

          {/* Active instances */}
          {activeCount > 0 && (
            <div className="border-b border-border px-2 py-1.5 max-h-40 overflow-y-auto shrink-0">
              <div className="text-[9px] text-gray-600 uppercase tracking-wide mb-1">
                Active Indicators
              </div>
              {selected.map(inst => {
                const def = getIndicatorById(inst.id)
                if (!def) return null
                return (
                  <div
                    key={inst.key}
                    className="flex items-center gap-1.5 px-1.5 py-0.5 rounded text-xs mb-0.5"
                    style={{ background: 'rgba(6,182,212,0.08)' }}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ background: def.color }}
                    />
                    <span className="font-semibold text-gray-200 min-w-[40px]">
                      {def.shortName}
                    </span>
                    <span className="text-[9px] text-gray-600">
                      {def.placement === 'overlay' ? '◆' : '▣'}
                    </span>
                    {def.params.map(pp => (
                      <span key={pp.name} className="flex items-center gap-0.5">
                        <span className="text-[9px] text-gray-600">{pp.name}:</span>
                        <input
                          type="number"
                          className="w-12 px-1 py-px text-xs bg-bg border border-border rounded text-gray-200 text-center"
                          value={inst.params[pp.name] ?? pp.default}
                          min={pp.min}
                          max={pp.max}
                          step={pp.step ?? 1}
                          onChange={e => handleParamChange(inst.key, pp.name, Number(e.target.value))}
                          onClick={e => e.stopPropagation()}
                        />
                      </span>
                    ))}
                    <button
                      className="bg-transparent border-0 text-red-400 cursor-pointer text-[11px] px-0.5 ml-auto hover:text-red-300"
                      onClick={() => handleRemove(inst.key)}
                      title="Remove"
                    >
                      ✕
                    </button>
                  </div>
                )
              })}
            </div>
          )}

          {/* Search */}
          <input
            className="mx-3 my-2 px-2.5 py-1.5 text-xs bg-bg border border-border rounded text-gray-200 outline-none shrink-0 focus:border-violet-500"
            type="text"
            placeholder="Search indicators..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            autoFocus
          />

          {/* Indicator list */}
          <div className="flex-1 min-h-0 overflow-y-auto pb-2 px-1">
            {INDICATOR_CATEGORIES.map(cat => {
              const catIndicators = filteredIndicators.filter(ind => ind.category === cat.id)
              if (catIndicators.length === 0) return null
              const expanded = expandedCats.has(cat.id)
              const activeInCat = catIndicators.reduce((s, ind) => s + (activeCountById[ind.id] ?? 0), 0)

              return (
                <div key={cat.id}>
                  <div
                    className="flex items-center gap-1.5 px-2 py-2 cursor-pointer select-none text-xs font-semibold text-gray-400 hover:text-gray-300"
                    onClick={() => toggleCat(cat.id)}
                  >
                    <span className="text-[10px]">{expanded ? '▼' : '▶'}</span>
                    <span>{cat.label}</span>
                    {activeInCat > 0 && (
                      <span className="text-[9px] text-cyan-400 ml-1">{activeInCat} active</span>
                    )}
                    <span className="ml-auto text-[9px] text-gray-600 bg-bg px-1.5 py-px rounded-full">
                      {catIndicators.length}
                    </span>
                  </div>

                  {expanded && catIndicators.map((ind: IndicatorDef) => {
                    const count = activeCountById[ind.id] ?? 0
                    const hovered = hoveredRow === ind.id
                    return (
                      <div
                        key={ind.id}
                        className={`flex items-center gap-1.5 pl-5 pr-2 py-1 cursor-pointer rounded text-xs text-gray-400 transition-colors ${hovered ? 'bg-cyan-500/5 text-gray-300' : ''}`}
                        onMouseEnter={() => setHoveredRow(ind.id)}
                        onMouseLeave={() => setHoveredRow(null)}
                        onClick={() => handleAdd(ind)}
                      >
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ background: ind.color }}
                        />
                        <span className={count > 0 ? 'font-semibold text-gray-200' : ''}>
                          {ind.shortName}
                        </span>
                        <span className="text-[9px] text-gray-600">
                          {ind.placement === 'overlay' ? '◆' : '▣'}
                        </span>
                        {ind.params.length > 0 && (
                          <span className="text-[9px] text-gray-600">
                            ({ind.params.map(pp => pp.default).join(',')})
                          </span>
                        )}
                        {count > 0 && (
                          <span className="text-[9px] text-cyan-400 font-semibold">×{count}</span>
                        )}
                        <button
                          className="bg-bg border border-border text-cyan-400 cursor-pointer text-[9px] px-1.5 py-0.5 rounded ml-auto shrink-0 hover:bg-cyan-500/10"
                          onClick={e => { e.stopPropagation(); handleAdd(ind) }}
                          title={`Add ${ind.shortName}`}
                        >
                          + Add
                        </button>
                      </div>
                    )
                  })}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
