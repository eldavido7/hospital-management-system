"use client"

import type React from "react"

import { useState, useRef, useEffect } from "react"
import { Input } from "@/components/ui/input"
import { Search } from "lucide-react"
import { cn } from "@/lib/utils"
import { useDebouncedSearch } from "@/lib/client/use-debounced-search"

interface SearchSuggestionsProps {
  placeholder?: string
  onSearch: (term: string) => void
  onSelect?: (item: any) => void
  getSuggestions: (term: string) => Promise<any[]>
  renderSuggestion: (item: any) => React.ReactNode
  className?: string
  inputClassName?: string
  debounceMs?: number
}

export function SearchSuggestions({
  placeholder = "Search...",
  onSearch,
  onSelect,
  getSuggestions,
  renderSuggestion,
  className,
  inputClassName,
  debounceMs = 300,
}: SearchSuggestionsProps) {
  const [searchTerm, setSearchTerm] = useState("")
  const [suggestions, setSuggestions] = useState<any[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [showSuggestions, setShowSuggestions] = useState(false)
  const debouncedSearchTerm = useDebouncedSearch(searchTerm, debounceMs)
  const searchRef = useRef<HTMLDivElement>(null)

  // Handle click outside to close suggestions
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(event.target as Node)) {
        setShowSuggestions(false)
      }
    }

    document.addEventListener("mousedown", handleClickOutside)
    return () => {
      document.removeEventListener("mousedown", handleClickOutside)
    }
  }, [])

  useEffect(() => {
    let active = true
    if (!debouncedSearchTerm || debouncedSearchTerm !== searchTerm.trim()) {
      setSuggestions([])
      setIsLoading(false)
      setShowSuggestions(false)
      return () => { active = false }
    }

    setIsLoading(true)
    void getSuggestions(debouncedSearchTerm)
      .then((results) => {
        if (active) {
          setSuggestions(results)
          setShowSuggestions(true)
          onSearch(debouncedSearchTerm)
        }
      })
      .catch((error) => {
        console.error("Error fetching suggestions:", error)
        if (active) setSuggestions([])
      })
      .finally(() => { if (active) setIsLoading(false) })

    return () => { active = false }
  }, [debouncedSearchTerm, searchTerm, getSuggestions, onSearch])

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSearchTerm(e.target.value)
    setSuggestions([])
    setShowSuggestions(false)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault()
    }
  }

  const handleSuggestionClick = (item: any) => {
    if (onSelect) {
      onSelect(item)
    }
    setShowSuggestions(false)
  }

  return (
    <div ref={searchRef} className={cn("relative w-full", className)}>
      <div className="relative">
        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input
          type="search"
          placeholder={placeholder}
          className={cn("pl-8", inputClassName)}
          value={searchTerm}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          onFocus={() => debouncedSearchTerm.length >= 3 && suggestions.length > 0 && setShowSuggestions(true)}
        />
        {isLoading && (
          <div className="absolute right-2.5 top-2.5">
            <div className="animate-spin h-4 w-4 border-2 border-primary border-t-transparent rounded-full" />
          </div>
        )}
      </div>

      {showSuggestions && suggestions.length > 0 && (
        <div className="absolute z-10 w-full mt-1 bg-card border border-border rounded-md shadow-lg max-h-60 overflow-y-auto">
          <ul className="py-1">
            {suggestions.map((item, index) => (
              <li
                key={index}
                className="px-3 py-2 hover:bg-accent cursor-pointer"
                onClick={() => handleSuggestionClick(item)}
              >
                {renderSuggestion(item)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

