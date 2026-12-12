"use client"

import { useId, useMemo, useRef, useState } from "react"
import { ClockIcon, HourglassLowIcon, PlusIcon, XIcon } from "@phosphor-icons/react"

import type { GrocerySection } from "@/lib/db/schema"
import {
  type AddPrompt,
  type CatalogueEntry,
  matchCatalogue,
  nameKey,
  type Section,
  sectionLabel,
} from "@/lib/groceries"
import { cn } from "@/lib/utils"

export type NewThing = { name: string; section?: GrocerySection }

type Option = {
  name: string
  section: GrocerySection
  group: "Suggested" | "You often get" | "Everyday things" | null
  prompt?: AddPrompt
}

/** Typed separators: a comma, semicolon or new line ends a tag. */
const SEPARATOR = /[,;\n]/

/** Before anything's typed: suggestions, then the household's usuals, then common things. */
const USUALS = 24
const EVERYDAY = 24

const tidy = (s: string) => s.replace(/\s+/g, " ").trim()
const capitalise = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)

/**
 * The add box: type a thing and a comma (or pick one from the list) and it becomes a tag; add
 * them all at once with Enter or the button. Before anything's typed, the list offers what's
 * due again and probably finished (from receipts), then what the household usually gets, then
 * everyday things; as they type, what matches, best first. It grows as they use it.
 */
export function AddItems({
  catalogue,
  prompts,
  sections,
  onList,
  onAdd,
}: {
  catalogue: CatalogueEntry[]
  prompts: AddPrompt[]
  sections: Section[]
  onList: string[]
  onAdd: (things: NewThing[]) => void
}) {
  const [tags, setTags] = useState<NewThing[]>([])
  const [text, setText] = useState("")
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const field = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const id = useId()

  const listed = useMemo(() => new Set(onList.map(nameKey)), [onList])
  const except = useMemo(() => [...onList, ...tags.map((t) => t.name)], [onList, tags])

  const options: Option[] = useMemo(() => {
    const typed = tidy(text)
    if (typed) {
      const promptFor = new Map(prompts.map((p) => [nameKey(p.name), p]))
      return matchCatalogue(catalogue, typed, except).map((e) => ({
        name: e.name,
        section: e.section,
        group: null,
        prompt: promptFor.get(nameKey(e.name)),
      }))
    }
    const skip = new Set(except.map(nameKey))
    const take = (name: string) => {
      const key = nameKey(name)
      if (skip.has(key)) return false
      skip.add(key)
      return true
    }
    const suggested: Option[] = prompts
      .filter((p) => take(p.name))
      .map((p) => ({ name: p.name, section: p.section, group: "Suggested", prompt: p }))
    const usuals: Option[] = catalogue
      .filter((e) => e.uses > 0 && take(e.name))
      .slice(0, USUALS)
      .map((e) => ({ name: e.name, section: e.section, group: "You often get" }))
    const everyday: Option[] = catalogue
      .filter((e) => e.uses === 0 && take(e.name))
      .slice(0, Math.max(0, EVERYDAY - Math.floor(usuals.length / 2)))
      .map((e) => ({ name: e.name, section: e.section, group: "Everyday things" }))
    return [...suggested, ...usuals, ...everyday]
  }, [text, catalogue, prompts, except])

  const showing = open && options.length > 0
  const pending = tags.length + (tidy(text) ? 1 : 0)

  /** Turn names into tags, once each, keeping a section when the name came from the list. */
  function tag(names: (string | NewThing)[]) {
    setTags((prev) => {
      const next = [...prev]
      for (const n of names) {
        const thing = typeof n === "string" ? { name: capitalise(tidy(n)) } : n
        if (!thing.name || thing.name.length > 80) continue
        if (next.some((t) => nameKey(t.name) === nameKey(thing.name))) continue
        next.push({ ...thing, section: thing.section ?? sectionOf(thing.name) })
      }
      return next
    })
  }

  /** A typed name the catalogue knows keeps its aisle. */
  function sectionOf(name: string) {
    return catalogue.find((e) => nameKey(e.name) === nameKey(name))?.section
  }

  function change(value: string) {
    if (SEPARATOR.test(value)) {
      const parts = value.split(SEPARATOR)
      const rest = parts.pop() ?? ""
      tag(parts)
      setText(rest.trimStart())
    } else {
      setText(value)
    }
    setActive(-1)
    setOpen(true)
  }

  function pick(o: Option) {
    tag([{ name: o.name, section: o.section }])
    setText("")
    setActive(-1)
    input.current?.focus()
  }

  function submit() {
    const typed = tidy(text)
    const all = [...tags]
    if (typed && !all.some((t) => nameKey(t.name) === nameKey(typed))) {
      all.push({ name: capitalise(typed), section: sectionOf(typed) })
    }
    if (all.length === 0) return
    onAdd(all)
    setTags([])
    setText("")
    setActive(-1)
    input.current?.focus()
  }

  function keyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return
    switch (e.key) {
      case "ArrowDown":
        if (!options.length) return
        e.preventDefault()
        setOpen(true)
        move(active < options.length - 1 ? active + 1 : 0)
        return
      case "ArrowUp":
        if (!options.length) return
        e.preventDefault()
        move(active > 0 ? active - 1 : options.length - 1)
        return
      case "Enter":
        e.preventDefault()
        if (showing && active >= 0) pick(options[active])
        else submit()
        return
      case "Tab":
        if (tidy(text)) {
          e.preventDefault()
          tag([text])
          setText("")
        }
        return
      case "Escape":
        if (showing) {
          e.preventDefault()
          setOpen(false)
          setActive(-1)
        } else if (text) {
          setText("")
        }
        return
      case "Backspace":
        // on an empty box, the last tag goes back to being text to fix
        if (!text && tags.length > 0) {
          e.preventDefault()
          const last = tags[tags.length - 1]
          setTags(tags.slice(0, -1))
          setText(last.name)
        }
        return
    }
  }

  function move(i: number) {
    setActive(i)
    list.current?.querySelector(`[data-index="${i}"]`)?.scrollIntoView({ block: "nearest" })
  }

  /** A tap anywhere in the box, not just on the text, is a tap to type. */
  function tapToType(e: React.PointerEvent) {
    if (e.target === e.currentTarget) {
      e.preventDefault()
      input.current?.focus()
    }
  }

  function focus() {
    setOpen(true)
    // on a phone, bring the box to the top so the list has room above the keyboard
    if (window.matchMedia("(max-width: 639px)").matches) {
      setTimeout(() => field.current?.scrollIntoView({ block: "start", behavior: "smooth" }), 250)
    }
  }

  return (
    <div
      className="relative"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setOpen(false)
          setActive(-1)
        }
      }}
    >
      <div
        ref={field}
        onPointerDown={tapToType}
        className={cn(
          "flex min-h-12 w-full scroll-mt-[calc(4rem+env(safe-area-inset-top))] items-end gap-2 rounded-xl border border-input bg-background p-1.5 pl-2 shadow-xs transition-[border-color,box-shadow] dark:bg-input/30",
          "focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/40"
        )}
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 self-center" onPointerDown={tapToType}>
          {tags.map((t, i) => {
            const already = listed.has(nameKey(t.name))
            return (
              <span
                key={nameKey(t.name)}
                className={cn(
                  "inline-flex h-8 max-w-full animate-in items-center gap-0.5 rounded-full pr-0.5 pl-3 text-sm font-medium duration-150 fade-in-0 zoom-in-95",
                  already ? "bg-muted text-muted-foreground" : "bg-primary/10 text-foreground ring-1 ring-primary/20 ring-inset"
                )}
                title={already ? "Already on the list" : undefined}
              >
                <span className="truncate">{t.name}</span>
                {already && <span className="sr-only"> (already on the list)</span>}
                <button
                  type="button"
                  aria-label={`Remove ${t.name}`}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setTags(tags.filter((_, j) => j !== i))
                    input.current?.focus()
                  }}
                  className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
                >
                  <XIcon className="size-3.5" weight="bold" />
                </button>
              </span>
            )
          })}
          <input
            ref={input}
            value={text}
            onChange={(e) => change(e.target.value)}
            onKeyDown={keyDown}
            onFocus={focus}
            onClick={() => setOpen(true)}
            placeholder={tags.length ? "Add more…" : "Add milk, bread, eggs…"}
            role="combobox"
            aria-label="Add to the list"
            aria-describedby={`${id}-hint`}
            aria-expanded={showing}
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            aria-activedescendant={showing && active >= 0 ? `${id}-o${active}` : undefined}
            enterKeyHint={pending > 0 ? "done" : "enter"}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="sentences"
            spellCheck={false}
            className="h-9 min-w-[8rem] flex-1 bg-transparent px-1 text-base outline-none placeholder:text-muted-foreground sm:text-sm"
          />
        </div>
        <button
          type="button"
          onPointerDown={(e) => e.preventDefault()}
          onClick={submit}
          disabled={pending === 0}
          aria-label={pending > 1 ? `Add ${pending} things to the list` : "Add to the list"}
          className={cn(
            "flex h-9 shrink-0 items-center justify-center gap-1 rounded-lg bg-primary px-2.5 text-sm font-medium text-primary-foreground transition-all outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-95",
            "disabled:bg-muted disabled:text-muted-foreground",
            pending > 1 ? "min-w-9" : "w-9"
          )}
        >
          {pending > 1 ? (
            <>
              <PlusIcon weight="bold" className="size-4" aria-hidden />
              <span className="tabular-nums">Add {pending}</span>
            </>
          ) : (
            <PlusIcon weight="bold" className="size-4" aria-hidden />
          )}
        </button>
      </div>

      <p id={`${id}-hint`} className="sr-only">
        Separate several things with commas. Each becomes a tag; press Enter to add them all.
      </p>

      {showing && (
        <ul
          ref={list}
          id={`${id}-list`}
          role="listbox"
          aria-label="Things to add"
          onPointerDown={(e) => e.preventDefault()}
          className="mt-1.5 max-h-[min(22rem,45dvh)] animate-in overflow-y-auto overscroll-contain rounded-xl border bg-popover p-1 text-popover-foreground shadow-sm duration-150 fade-in-0 slide-in-from-top-1"
        >
          {options.map((o, i) => (
            <OptionRow
              key={`${o.group ?? "match"}-${nameKey(o.name)}`}
              id={`${id}-o${i}`}
              index={i}
              option={o}
              aisle={sectionLabel(o.section, sections)}
              heading={o.group && o.group !== options[i - 1]?.group ? o.group : null}
              active={i === active}
              typed={tidy(text)}
              onHover={() => setActive(i)}
              onPick={() => pick(o)}
            />
          ))}
        </ul>
      )}
    </div>
  )
}

function OptionRow({
  id,
  index,
  option: o,
  aisle,
  heading,
  active,
  typed,
  onHover,
  onPick,
}: {
  id: string
  index: number
  option: Option
  aisle: string
  heading: string | null
  active: boolean
  typed: string
  onHover: () => void
  onPick: () => void
}) {
  const Icon = o.prompt?.kind === "finished" ? HourglassLowIcon : ClockIcon
  return (
    <>
      {heading && (
        <li
          role="presentation"
          className="px-2.5 pt-2.5 pb-1 text-[0.6875rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase first:pt-1.5"
        >
          {heading}
        </li>
      )}
      <li
        id={id}
        role="option"
        aria-selected={active}
        data-index={index}
        onPointerMove={onHover}
        onClick={onPick}
        className={cn(
          "flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2.5 py-1.5 transition-colors select-none",
          active ? "bg-accent text-accent-foreground" : "active:bg-accent/70"
        )}
      >
        <span className="grid min-w-0 flex-1">
          <span className="truncate text-base first-letter:uppercase sm:text-sm">
            <Highlight text={o.name} typed={typed} />
          </span>
          {o.prompt && (
            <span className="flex items-center gap-1 truncate text-xs text-muted-foreground">
              <Icon aria-hidden className={cn("size-3.5 shrink-0", o.prompt.kind === "due" ? "text-primary" : "text-warning")} />
              {o.prompt.reason}
            </span>
          )}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">{aisle}</span>
        <PlusIcon aria-hidden className="size-4 shrink-0 text-primary" />
      </li>
    </>
  )
}

/** The typed part of a name, in bold, where it first appears. */
function Highlight({ text, typed }: { text: string; typed: string }) {
  const at = typed ? text.toLowerCase().indexOf(typed.toLowerCase()) : -1
  if (at < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, at)}
      <mark className="bg-transparent font-semibold text-foreground">{text.slice(at, at + typed.length)}</mark>
      {text.slice(at + typed.length)}
    </>
  )
}
