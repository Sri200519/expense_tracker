"use client"

import { useState, useCallback, useRef, useEffect } from "react"
import { Plus, Coffee, ShoppingBag, Car, Utensils, Home, Zap, MoreHorizontal, Trash2, Camera, X, Loader2, Check, Calendar, BarChart3, Receipt, Book, Tv, Package, ShoppingCart, Gift } from "lucide-react"
import { cn } from "@/lib/utils"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { SpendingDashboard } from "./spending-dashboard"
import { useToast } from "@/hooks/use-toast"
import { addExpense, type ExpensePayload } from "@/lib/expense-api"
import { SPENT_FOR_OPTIONS, computeAmexCreditBalances, computeBudgetSummary, spentForLabel } from "@/lib/budgets"

interface Expense {
  id: string
  amount: number
  category: string
  merchant: string
  date: Date
  paymentMethod?: string
  spentFor?: string | null
  pending?: boolean
  owedAmount?: number
  owedStatus?: string | null
  owedBy?: string | null
  expectedCredit?: number
  creditProgram?: string | null
  statementAmount?: number | null
  notes?: string
  receiptImageUrl?: string | null
}

interface ScannedData {
  merchant: string
  amount: string
  date: Date | null
}

const categories = [
  { name: "Food", icon: Utensils, color: "bg-orange-500/20 text-orange-400" },
  { name: "Shopping", icon: ShoppingBag, color: "bg-pink-500/20 text-pink-400" },
  { name: "School", icon: Book, color: "bg-blue-500/20 text-blue-400" },
  { name: "Transport", icon: Car, color: "bg-yellow-500/20 text-yellow-400" },
  { name: "Entertainment", icon: Tv, color: "bg-purple-500/20 text-purple-400" },
  { name: "Paraphernalia", icon: Package, color: "bg-gray-500/20 text-gray-400" },
  { name: "Groceries", icon: ShoppingCart, color: "bg-green-500/20 text-green-400" },
  { name: "Gifts", icon: Gift, color: "bg-rose-500/20 text-rose-400" },
  { name: "Other", icon: MoreHorizontal, color: "bg-gray-500/20 text-gray-400" },
]

const initialExpenses: Expense[] = []

function compressImage(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const result = event.target?.result as string;
      const img = new Image();
      img.src = result;
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          const MAX_WIDTH = 1200;
          const MAX_HEIGHT = 1200;
          let width = img.width;
          let height = img.height;

          if (width > height) {
            if (width > MAX_WIDTH) {
              height *= MAX_WIDTH / width;
              width = MAX_WIDTH;
            }
          } else {
            if (height > MAX_HEIGHT) {
              width *= MAX_HEIGHT / height;
              height = MAX_HEIGHT;
            }
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.8));
        } catch (e) {
          console.warn("Canvas compression failed, using original image", e);
          resolve(result);
        }
      };
      img.onerror = (error) => {
        console.warn("Image load failed for compression, using original image", error);
        resolve(result);
      };
    };
    reader.onerror = (error) => {
      reject(new Error("Failed to read file: " + error));
    };
  });
}

async function extractReceiptData(image: string | File | Blob): Promise<ScannedData> {
  try {
    let imageBlob: Blob;

    if (typeof image === 'string') {
      const response = await fetch(image);
      imageBlob = await response.blob();
    } else {
      imageBlob = image;
    }

    // Convert HEIC to JPEG if needed
    if (imageBlob.type === 'image/heic' || imageBlob.type === 'image/heif' ||
      (image instanceof File && (image.name.toLowerCase().endsWith('.heic') || image.name.toLowerCase().endsWith('.heif')))) {
      try {
        const heic2any = (await import('heic2any')).default;
        const converted = await heic2any({
          blob: imageBlob,
          toType: 'image/jpeg',
          quality: 0.8
        });
        imageBlob = Array.isArray(converted) ? converted[0] : converted;
      } catch (e) {
        console.warn('Failed to convert HEIC to JPEG', e);
      }
    }

    const base64Image = await compressImage(imageBlob);

    const res = await fetch('/api/ocr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: base64Image })
    });

    if (!res.ok) {
      let errText = res.statusText;
      try {
        const errorData = await res.json();
        errText = errorData.error || errText;
      } catch (e) {
        // ignore json parse error
      }
      throw new Error(`OCR API failed: ${res.status} - ${errText}`);
    }

    const data = await res.json();
    return {
      merchant: data.merchant,
      amount: data.amount,
      date: data.date ? new Date(data.date) : new Date()
    };
  } catch (error) {
    console.error("OCR Error:", error);
    return { merchant: "Scan Failed", amount: "", date: new Date() };
  }
}

function SpentForPicker({
  value,
  onChange,
}: {
  value: string | null
  onChange: (value: string | null) => void
}) {
  return (
    <div className="grid grid-cols-4 gap-2">
      {SPENT_FOR_OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(value === option.value ? null : option.value)}
          className={cn(
            "flex min-h-[52px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-2 font-medium transition-all active:scale-95",
            value === option.value
              ? "bg-primary text-primary-foreground"
              : "bg-secondary text-muted-foreground"
          )}
          aria-label={`Spent for ${option.value}`}
          aria-pressed={value === option.value}
        >
          <span className="text-base leading-none">{option.emoji}</span>
          <span className="w-full truncate text-center text-[10px] leading-tight">{option.value}</span>
        </button>
      ))}
    </div>
  )
}

export function ExpenseTracker() {
  const { toast } = useToast()
  const [activeTab, setActiveTab] = useState<"home" | "activity" | "insights">("home")
  const [expenses, setExpenses] = useState<Expense[]>(initialExpenses)
  const [tracking, setTracking] = useState<any[]>([])
  const [isLoadingExpenses, setIsLoadingExpenses] = useState(true)
  const [visibleExpenseCount, setVisibleExpenseCount] = useState(10)

  useEffect(() => {
    const fetchExpenses = async () => {
      try {
        const res = await fetch("/api/expenses", { cache: "no-store" })
        const data = await res.json()
        if (data.success && data.expenses) {
          const formatted = data.expenses
            .map((e: any) => ({
              ...e,
              date: new Date(e.date)
            }))
            .filter((e: Expense) => Number.isFinite(e.amount) && (e.amount > 0 || (e.expectedCredit || 0) > 0 || (e.owedAmount || 0) > 0))
          setExpenses(formatted)
          setTracking(Array.isArray(data.tracking) ? data.tracking : [])
        }
      } catch (error) {
        console.error("Failed to fetch expenses:", error)
      } finally {
        setIsLoadingExpenses(false)
      }
    }
    fetchExpenses()
  }, [])

  const [showForm, setShowForm] = useState(false)
  const [amount, setAmount] = useState("")
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null)
  const [merchant, setMerchant] = useState("")
  const [paymentMethod, setPaymentMethod] = useState("Card")
  const [notes, setNotes] = useState("")
  const [isSubmitting, setIsSubmitting] = useState(false)

  const [receiptImage, setReceiptImage] = useState<string | null>(null)
  const [isScanning, setIsScanning] = useState(false)
  const [showConfirmSheet, setShowConfirmSheet] = useState(false)
  const [confirmAmount, setConfirmAmount] = useState("")
  const [confirmMerchant, setConfirmMerchant] = useState("")
  const [confirmCategory, setConfirmCategory] = useState<string | null>(null)
  const [confirmDate, setConfirmDate] = useState<Date | null>(null)
  const [confirmPaymentMethod, setConfirmPaymentMethod] = useState("Card")
  const [confirmNotes, setConfirmNotes] = useState("")
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Quick Add state
  const [quickAmount, setQuickAmount] = useState("")
  const [quickMerchant, setQuickMerchant] = useState("")
  const [quickCategory, setQuickCategory] = useState<string>("Food")
  const [quickPaymentMethod, setQuickPaymentMethod] = useState("Card")
  const [quickSpentFor, setQuickSpentFor] = useState<string | null>(null)
  const [spentFor, setSpentFor] = useState<string | null>(null)
  const [confirmSpentFor, setConfirmSpentFor] = useState<string | null>(null)
  const [isQuickSubmitting, setIsQuickSubmitting] = useState(false)
  const [quickSuccess, setQuickSuccess] = useState(false)
  const quickInputRef = useRef<HTMLInputElement>(null)

  const [expenseToDelete, setExpenseToDelete] = useState<string | null>(null)
  const [showFilters, setShowFilters] = useState(false)
  const [showOwed, setShowOwed] = useState(false)
  const [settlingId, setSettlingId] = useState<string | null>(null)
  const [filterSearch, setFilterSearch] = useState("")
  const [filterPeople, setFilterPeople] = useState<string[]>([])
  const [filterCategories, setFilterCategories] = useState<string[]>([])
  const [filterPayments, setFilterPayments] = useState<string[]>([])
  const [filterFromMonth, setFilterFromMonth] = useState("")
  const [filterToMonth, setFilterToMonth] = useState("")
  const [filterSort, setFilterSort] = useState<"newest" | "largest">("newest")
  const [isDeleting, setIsDeleting] = useState(false)

  const monthlyTotal = expenses
    .filter(e => {
      const now = new Date()
      return e.date.getMonth() === now.getMonth() && e.date.getFullYear() === now.getFullYear()
    })
    .reduce((sum, e) => sum + e.amount, 0)
  const budget = computeBudgetSummary(expenses)
  const amexCredits = computeAmexCreditBalances(expenses)
  const anviEntry = budget.bySpentFor.find((entry) => entry.value === "Anvi")
  const monthName = new Date().toLocaleDateString("en-US", { month: "long" })
  const categorySegments = (() => {
    const now = new Date()
    const totals = new Map<string, number>()
    for (const expense of expenses) {
      if (expense.date.getMonth() === now.getMonth() && expense.date.getFullYear() === now.getFullYear() && expense.amount > 0) {
        totals.set(expense.category, (totals.get(expense.category) || 0) + expense.amount)
      }
    }
    const colors: Record<string, string> = {
      Food: "#f59e0b", Groceries: "#10b981", Gifts: "#f43f5e", Shopping: "#ec4899",
      Entertainment: "#a78bfa", Transport: "#38bdf8", School: "#60a5fa",
      Paraphernalia: "#94a3b8", Other: "#475569",
    }
    return [...totals.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([category, total]) => ({ category, total, color: colors[category] || "#475569" }))
  })()

  const monthKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`
  const availableMonths = [...new Set(expenses.map((expense) => monthKey(expense.date)))].sort()
  const availablePayments = [...new Set(expenses.map((expense) => expense.paymentMethod || "Card"))].sort()
  const filtersActive =
    filterSearch.trim() !== "" || filterPeople.length > 0 || filterCategories.length > 0 ||
    filterPayments.length > 0 || filterFromMonth !== "" || filterToMonth !== ""
  const filteredExpenses = expenses
    .filter((expense) => {
      if (filterSearch.trim() && !expense.merchant.toLowerCase().includes(filterSearch.trim().toLowerCase())) return false
      if (filterPeople.length > 0 && !filterPeople.includes(expense.spentFor || "Untagged")) return false
      if (filterCategories.length > 0 && !filterCategories.includes(expense.category)) return false
      if (filterPayments.length > 0 && !filterPayments.includes(expense.paymentMethod || "Card")) return false
      const key = monthKey(expense.date)
      if (filterFromMonth && key < filterFromMonth) return false
      if (filterToMonth && key > filterToMonth) return false
      return true
    })
    .sort((a, b) => (filterSort === "largest" ? b.amount - a.amount : b.date.getTime() - a.date.getTime()))
  const filteredTotal = filteredExpenses.reduce((sum, expense) => sum + expense.amount, 0)
  const toggleFilter = (list: string[], setList: (next: string[]) => void, value: string) =>
    setList(list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value])
  const clearFilters = () => {
    setFilterSearch(""); setFilterPeople([]); setFilterCategories([])
    setFilterPayments([]); setFilterFromMonth(""); setFilterToMonth("")
  }
  const exportFilteredCsv = () => {
    const rows = [
      ["Date", "Merchant", "Category", "Spent For", "Payment Method", "Amount"],
      ...filteredExpenses.map((expense) => [
        expense.date.toISOString().slice(0, 10), expense.merchant, expense.category,
        expense.spentFor || "Untagged", expense.paymentMethod || "Card", expense.amount.toFixed(2),
      ]),
    ]
    const csv = rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n")
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }))
    const link = document.createElement("a")
    link.href = url; link.download = "expenses-filtered.csv"; link.click()
    URL.revokeObjectURL(url)
  }

  const settleOwedInApp = async (id: string) => {
    setSettlingId(id)
    try {
      const res = await fetch("/api/settle-owed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      })
      const data = await res.json()
      if (!data.success) throw new Error(data.error || "Failed to settle")
      setExpenses((prev) =>
        prev.map((expense) => (expense.id === id ? { ...expense, owedStatus: "Settled" } : expense)),
      )
      toast({ title: "Settled", description: "Marked as paid back." })
    } catch (error: any) {
      toast({ title: "Failed to settle", description: error.message || "Please try again.", variant: "destructive" })
    } finally {
      setSettlingId(null)
    }
  }

  // Quick Add handler - ultra-fast expense entry
  const handleQuickAdd = useCallback(async () => {
    if (!quickAmount || isQuickSubmitting) return

    const parsedAmount = parseFloat(quickAmount)
    if (isNaN(parsedAmount) || parsedAmount <= 0) return

    setIsQuickSubmitting(true)

    const expenseDate = new Date()
    const payload: ExpensePayload = {
      date: expenseDate.toISOString(),
      merchant: quickMerchant || "Quick Entry",
      amount: parsedAmount,
      category: quickCategory,
      paymentMethod: quickPaymentMethod,
      spentFor: quickSpentFor,
      notes: "",
      receiptImageUrl: null,
    }

    const result = await addExpense(payload)

    setIsQuickSubmitting(false)

    if (result.success) {
      const newExpense: Expense = {
        id: result.id || Date.now().toString(),
        amount: parsedAmount,
        category: quickCategory,
        merchant: quickMerchant || "Quick Entry",
        date: expenseDate,
        paymentMethod: quickPaymentMethod,
        spentFor: quickSpentFor,
      }

      setExpenses(prev => [newExpense, ...prev])
      setQuickAmount("")
      setQuickMerchant("")
      setQuickSuccess(true)

      // Brief success flash, then reset
      setTimeout(() => setQuickSuccess(false), 1000)

      // Refocus input for next entry
      quickInputRef.current?.focus()
    } else {
      toast({
        title: "Failed to save",
        description: result.error || "Please try again.",
        variant: "destructive",
      })
    }
  }, [quickAmount, quickCategory, quickMerchant, quickPaymentMethod, quickSpentFor, isQuickSubmitting, toast])

  const handleAddExpense = useCallback(async () => {
    if (!amount || !selectedCategory) return

    setIsSubmitting(true)

    const expenseDate = new Date()
    const payload: ExpensePayload = {
      date: expenseDate.toISOString(),
      merchant: merchant || "Unknown",
      amount: parseFloat(amount),
      category: selectedCategory,
      paymentMethod: paymentMethod,
      spentFor: spentFor,
      notes: notes,
      receiptImageUrl: null,
    }

    const result = await addExpense(payload)

    setIsSubmitting(false)

    if (result.success) {
      const newExpense: Expense = {
        id: result.id || Date.now().toString(),
        amount: parseFloat(amount),
        category: selectedCategory,
        merchant: merchant || "Unknown",
        date: expenseDate,
        paymentMethod: paymentMethod,
        spentFor: spentFor,
        notes: notes,
        receiptImageUrl: null,
      }

      setExpenses(prev => [newExpense, ...prev])
      setAmount("")
      setSelectedCategory(null)
      setMerchant("")
      setPaymentMethod("Card")
      setNotes("")
      setShowForm(false)

      toast({
        title: "Expense added",
        description: `$${parseFloat(amount).toFixed(2)} at ${merchant || "Unknown"} saved successfully.`,
      })
    } else {
      toast({
        title: "Failed to add expense",
        description: result.error || "Please try again.",
        variant: "destructive",
      })
    }
  }, [amount, selectedCategory, merchant, paymentMethod, spentFor, notes, toast])

  const handleDeleteExpense = useCallback((id: string) => {
    setExpenseToDelete(id)
  }, [])

  const confirmDelete = async () => {
    if (!expenseToDelete) return

    setIsDeleting(true)
    try {
      const res = await fetch(`/api/delete-expense?id=${expenseToDelete}`, { method: "DELETE" })
      const data = await res.json()

      if (data.success) {
        setExpenses(prev => prev.filter(e => e.id !== expenseToDelete))
        toast({
          title: "Expense deleted",
          description: "The expense has been removed.",
        })
      } else {
        throw new Error(data.error)
      }
    } catch (error: any) {
      toast({
        title: "Failed to delete",
        description: error.message || "Please try again.",
        variant: "destructive",
      })
    } finally {
      setIsDeleting(false)
      setExpenseToDelete(null)
    }
  }

  const handleReceiptUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    const imageUrl = URL.createObjectURL(file)
    setReceiptImage(imageUrl)
    setIsScanning(true)

    try {
      const data = await extractReceiptData(file)
      setConfirmAmount(data.amount)
      setConfirmMerchant(data.merchant)
      setConfirmDate(data.date)
      setConfirmCategory(null)
      setShowConfirmSheet(true)
    } finally {
      setIsScanning(false)
    }
  }, [])

  const handleConfirmExpense = useCallback(async () => {
    if (!confirmAmount || !confirmCategory) return

    setIsSubmitting(true)

    const expenseDate = confirmDate || new Date()
    const payload: ExpensePayload = {
      date: expenseDate.toISOString(),
      merchant: confirmMerchant || "Unknown",
      amount: parseFloat(confirmAmount),
      category: confirmCategory,
      paymentMethod: confirmPaymentMethod,
      spentFor: confirmSpentFor,
      notes: confirmNotes,
      receiptImageUrl: receiptImage,
    }

    const result = await addExpense(payload)

    setIsSubmitting(false)

    if (result.success) {
      const newExpense: Expense = {
        id: result.id || Date.now().toString(),
        amount: parseFloat(confirmAmount),
        category: confirmCategory,
        merchant: confirmMerchant || "Unknown",
        date: expenseDate,
        paymentMethod: confirmPaymentMethod,
        spentFor: confirmSpentFor,
        notes: confirmNotes,
        receiptImageUrl: receiptImage,
      }

      setExpenses(prev => [newExpense, ...prev])

      setShowConfirmSheet(false)
      if (receiptImage) {
        URL.revokeObjectURL(receiptImage)
      }
      setReceiptImage(null)
      setConfirmAmount("")
      setConfirmMerchant("")
      setConfirmCategory(null)
      setConfirmDate(null)
      setConfirmPaymentMethod("Card")
      setConfirmNotes("")
      if (fileInputRef.current) {
        fileInputRef.current.value = ""
      }

      toast({
        title: "Receipt expense added",
        description: `$${parseFloat(confirmAmount).toFixed(2)} at ${confirmMerchant || "Unknown"} saved successfully.`,
      })
    } else {
      toast({
        title: "Failed to add expense",
        description: result.error || "Please try again.",
        variant: "destructive",
      })
    }
  }, [confirmAmount, confirmCategory, confirmMerchant, confirmDate, confirmPaymentMethod, confirmSpentFor, confirmNotes, receiptImage, toast])

  const handleCancelScan = useCallback(() => {
    if (receiptImage) {
      URL.revokeObjectURL(receiptImage)
    }
    setShowConfirmSheet(false)
    setReceiptImage(null)
    setIsScanning(false)
    setConfirmAmount("")
    setConfirmMerchant("")
    setConfirmCategory(null)
    setConfirmDate(null)
    setConfirmPaymentMethod("Card")
    setConfirmNotes("")
    if (fileInputRef.current) {
      fileInputRef.current.value = ""
    }
  }, [receiptImage])

  const getCategoryInfo = (categoryName: string) => {
    return categories.find(c => c.name === categoryName) || categories[categories.length - 1]
  }

  const formatDate = (date: Date) => {
    const now = new Date()
    const diffDays = Math.floor((now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24))

    if (diffDays === 0) return "Today"
    if (diffDays === 1) return "Yesterday"
    return date.toLocaleDateString("en-US", { month: "short", day: "numeric" })
  }

  return (
    <div className="min-h-dvh bg-background flex flex-col">
      {/* Main Content */}
      <div className="flex-1 pb-24">
        {activeTab !== "insights" ? (
          <div className="px-4 safe-area-pt max-w-md mx-auto w-full">
            <header className="mb-4">
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
                {monthName} · {activeTab === "home" ? "Budget" : "Activity"}
              </p>
              <h1 className="text-2xl font-extrabold tracking-tight text-foreground">
                {activeTab === "home" ? "Money, at a glance" : "All charges"}
              </h1>
            </header>

            {activeTab === "home" && (
              <>
                {/* Hero bento: the one number */}
                <div className="rounded-3xl border border-border bg-card p-5 mb-3">
                  <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
                    🤡 Remaining
                  </p>
                  <p className={cn("mt-1 text-5xl font-extrabold tracking-tight", budget.me.remaining < 0 ? "text-red-500" : "text-primary")}>
                    ${Math.abs(budget.me.remaining).toFixed(2)}
                    {budget.me.remaining < 0 && <span className="text-lg font-bold"> over</span>}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    of ${budget.me.limit.toFixed(0)} · ${budget.me.spent.toFixed(2)} spent
                    {budget.me.remaining >= 0 ? ` · about $${budget.me.perDayLeft.toFixed(2)}/day left` : ""}
                  </p>
                  <div className="mt-4 h-2 overflow-hidden rounded-full bg-secondary">
                    <div
                      className={cn("h-full rounded-full transition-all duration-500", budget.me.remaining < 0 ? "bg-red-500" : "bg-primary")}
                      style={{ width: `${Math.min(budget.me.percentUsed, 100)}%` }}
                    />
                  </div>
                  {categorySegments.length > 0 && (
                    <>
                      <div className="mt-5 flex h-2 overflow-hidden rounded-full bg-secondary">
                        {categorySegments.map((segment) => (
                          <div
                            key={segment.category}
                            style={{ width: `${monthlyTotal > 0 ? (segment.total / monthlyTotal) * 100 : 0}%`, background: segment.color }}
                          />
                        ))}
                      </div>
                      <p className="mt-2 text-xs text-muted-foreground">
                        {categorySegments.map((segment) => `${segment.category} $${segment.total.toFixed(0)}`).join(" · ")}
                        {" · "}${monthlyTotal.toFixed(2)} total
                      </p>
                    </>
                  )}
                </div>

                {/* Bento tiles */}
                <div className="grid grid-cols-2 gap-3 mb-3">
                  <button onClick={() => { setFilterPeople(["Anvi"]); setShowFilters(true); setActiveTab("activity") }} className="rounded-3xl border border-border bg-card p-4 text-left active:scale-[0.98] transition-transform">
                    <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">❤️ Anvi</p>
                    <p className="mt-1 text-2xl font-extrabold text-foreground">${(anviEntry?.spent || 0).toFixed(0)}</p>
                    <p className="text-xs text-muted-foreground">{anviEntry?.count || 0} charges this month</p>
                  </button>
                  <button onClick={() => setShowOwed(true)} className="rounded-3xl border border-border bg-card p-4 text-left active:scale-[0.98] transition-transform">
                    <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">🤞 Owed to you</p>
                    <p className="mt-1 text-2xl font-extrabold text-emerald-400">${budget.owed.total.toFixed(0)}</p>
                    <p className="text-xs text-muted-foreground">
                      {budget.owed.count > 0 ? `${budget.owed.count} outstanding` : "all settled"}
                    </p>
                  </button>
                </div>
                <div className="mb-5 flex flex-wrap gap-2">
                  {amexCredits.map((credit) => (
                    <span key={credit.id} className="rounded-full bg-secondary px-3 py-1.5 text-xs font-semibold text-emerald-300">
                      💳 {credit.label} ${credit.remaining.toFixed(0)} left
                    </span>
                  ))}
                  {budget.untagged.count > 0 && (
                    <span className="rounded-full bg-secondary px-3 py-1.5 text-xs font-semibold text-amber-300">
                      Untagged ${budget.untagged.spent.toFixed(2)} ({budget.untagged.count})
                    </span>
                  )}
                </div>
              </>
            )}

            {/* Quick Add Bar - Ultra-fast entry */}
            {activeTab === "activity" && (
            <div className={cn(
              "rounded-2xl p-3 mb-4 border transition-all duration-200",
              quickSuccess
                ? "bg-primary/10 border-primary"
                : "bg-card border-border"
            )}>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  handleQuickAdd()
                }}
                className="flex flex-col gap-2"
              >
                <div className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-lg text-muted-foreground">$</span>
                    <input
                      ref={quickInputRef}
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      value={quickAmount}
                      onChange={(e) => setQuickAmount(e.target.value)}
                      placeholder="0.00"
                      disabled={isQuickSubmitting}
                      className="w-full bg-secondary text-foreground text-lg font-medium rounded-xl py-3 pl-8 pr-3 focus:outline-none focus:ring-2 focus:ring-primary placeholder:text-muted-foreground disabled:opacity-50"
                    />
                  </div>
                  <select
                    value={quickCategory}
                    onChange={(e) => setQuickCategory(e.target.value)}
                    disabled={isQuickSubmitting}
                    className="bg-secondary text-foreground rounded-xl py-3 px-3 focus:outline-none focus:ring-2 focus:ring-primary appearance-none cursor-pointer disabled:opacity-50 w-[118px] shrink-0"
                  >
                    {categories.map((cat) => (
                      <option key={cat.name} value={cat.name}>{cat.name}</option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={quickMerchant}
                    onChange={(e) => setQuickMerchant(e.target.value)}
                    placeholder="Merchant"
                      autoComplete="off"
                      enterKeyHint="done"
                    disabled={isQuickSubmitting}
                    className="flex-1 min-w-0 bg-secondary text-foreground font-medium rounded-xl py-3 px-4 focus:outline-none focus:ring-2 focus:ring-primary placeholder:text-muted-foreground disabled:opacity-50"
                  />
                  <select
                    value={quickPaymentMethod}
                    onChange={(e) => setQuickPaymentMethod(e.target.value)}
                    disabled={isQuickSubmitting}
                    className="bg-secondary text-foreground rounded-xl py-3 px-3 focus:outline-none focus:ring-2 focus:ring-primary appearance-none cursor-pointer disabled:opacity-50 w-[96px] shrink-0"
                  >
                    <option value="Card">Card</option>
                    <option value="Cash">Cash</option>
                    <option value="Venmo">Venmo</option>
                  </select>
                  <button
                    type="submit"
                    disabled={!quickAmount || isQuickSubmitting}
                    className={cn(
                      "p-3 rounded-xl transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center min-w-[52px]",
                      quickSuccess
                        ? "bg-primary text-primary-foreground"
                        : "bg-primary text-primary-foreground"
                    )}
                  >
                    {isQuickSubmitting ? (
                      <Loader2 className="w-5 h-5 animate-spin" />
                    ) : quickSuccess ? (
                      <Check className="w-5 h-5" />
                    ) : (
                      <Plus className="w-5 h-5" />
                    )}
                  </button>
                </div>
              </form>
              <SpentForPicker value={quickSpentFor} onChange={setQuickSpentFor} />
              <p className="text-[10px] text-muted-foreground mt-2 text-center">Quick add: fill details, hit enter or add button</p>
            </div>
            )}

            {/* Action Buttons */}
            {activeTab === "activity" && !showForm && !receiptImage && (
              <div className="flex gap-3 mb-6">
                <button
                  onClick={() => setShowForm(true)}
                  className="flex-1 bg-primary text-primary-foreground rounded-2xl py-3 px-4 flex items-center justify-center gap-2 text-[15px] font-semibold active:scale-[0.98] transition-transform"
                >
                  <Plus className="w-5 h-5" />
                  Add Expense
                </button>
                <label className="flex-1 bg-card border border-border text-foreground rounded-2xl py-3 px-4 flex items-center justify-center gap-2 text-[15px] font-semibold active:scale-[0.98] transition-transform cursor-pointer">
                  <Camera className="w-5 h-5" />
                  Scan Receipt
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleReceiptUpload}
                    className="hidden"
                  />
                </label>
              </div>
            )}

            {/* Receipt Preview with Loading State */}
            {receiptImage && !showConfirmSheet && (
              <div className="bg-card rounded-2xl p-4 mb-6 border border-border animate-in fade-in slide-in-from-top-2 duration-200">
                <div className="relative">
                  <img
                    src={receiptImage}
                    alt="Receipt preview"
                    className="w-full h-48 object-cover rounded-xl"
                  />
                  <button
                    onClick={handleCancelScan}
                    className="absolute top-2 right-2 p-2 bg-background/80 backdrop-blur-sm rounded-full"
                  >
                    <X className="w-4 h-4 text-foreground" />
                  </button>
                </div>
                {isScanning && (
                  <div className="mt-4 flex items-center justify-center gap-3 py-4">
                    <Loader2 className="w-5 h-5 text-primary animate-spin" />
                    <span className="text-sm text-muted-foreground">Scanning receipt...</span>
                  </div>
                )}
              </div>
            )}

            {/* Manual Add Expense Form */}
            {showForm && (
              <div className="bg-card rounded-3xl p-5 mb-6 border border-border animate-in fade-in slide-in-from-top-2 duration-200">
                {/* Amount Input */}
                <div className="mb-5">
                  <label className="text-xs uppercase tracking-wide text-muted-foreground mb-2 block">Amount</label>
                  <div className="relative">
                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-2xl text-muted-foreground">$</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      placeholder="0.00"
                      autoFocus
                      className="w-full bg-secondary text-foreground text-2xl font-semibold rounded-xl py-4 pl-10 pr-4 focus:outline-none focus:ring-2 focus:ring-primary placeholder:text-muted-foreground"
                    />
                  </div>
                </div>

                {/* Category Selection */}
                <div className="mb-5">
                  <label className="text-xs uppercase tracking-wide text-muted-foreground mb-2 block">Category</label>
                  <div className="grid grid-cols-4 gap-2">
                    {categories.map((cat) => {
                      const Icon = cat.icon
                      return (
                        <button
                          key={cat.name}
                          onClick={() => setSelectedCategory(cat.name)}
                          className={cn(
                            "flex min-h-[64px] flex-col items-center justify-center gap-1.5 px-1 py-3 rounded-xl transition-all active:scale-95",
                            selectedCategory === cat.name
                              ? "bg-primary text-primary-foreground"
                              : "bg-secondary text-muted-foreground hover:bg-secondary/80"
                          )}
                        >
                          <Icon className="w-5 h-5" />
                          <span className="w-full truncate text-center text-[10px] font-medium leading-tight">{cat.name}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Merchant Input */}
                <div className="mb-5">
                  <label className="text-xs uppercase tracking-wide text-muted-foreground mb-2 block">Merchant</label>
                  <input
                    type="text"
                    value={merchant}
                    onChange={(e) => setMerchant(e.target.value)}
                    placeholder="Where did you spend?"
                    className="w-full bg-secondary text-foreground rounded-xl py-3.5 px-4 focus:outline-none focus:ring-2 focus:ring-primary placeholder:text-muted-foreground"
                  />
                </div>

                {/* Payment Method */}
                <div className="mb-5">
                  <label className="text-xs uppercase tracking-wide text-muted-foreground mb-2 block">Payment Method</label>
                  <div className="flex gap-2">
                    {["Card", "Cash", "Venmo"].map((method) => (
                      <button
                        key={method}
                        onClick={() => setPaymentMethod(method)}
                        className={cn(
                          "flex-1 py-2.5 rounded-xl text-sm font-medium transition-all active:scale-95",
                          paymentMethod === method
                            ? "bg-primary text-primary-foreground"
                            : "bg-secondary text-muted-foreground"
                        )}
                      >
                        {method}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Spent For */}
                <div className="mb-5">
                  <label className="text-xs uppercase tracking-wide text-muted-foreground mb-2 block">Spent For</label>
                  <SpentForPicker value={spentFor} onChange={setSpentFor} />
                </div>

                {/* Notes */}
                <div className="mb-5">
                  <label className="text-xs uppercase tracking-wide text-muted-foreground mb-2 block">Notes (optional)</label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Add a note..."
                    className="w-full bg-secondary text-foreground rounded-xl py-3.5 px-4 focus:outline-none focus:ring-2 focus:ring-primary placeholder:text-muted-foreground"
                  />
                </div>

                {/* Action Buttons */}
                <div className="flex gap-3">
                  <button
                    onClick={() => {
                      setShowForm(false)
                      setAmount("")
                      setSelectedCategory(null)
                      setMerchant("")
                      setPaymentMethod("Card")
                      setNotes("")
                    }}
                    disabled={isSubmitting}
                    className="flex-1 bg-secondary text-secondary-foreground rounded-xl py-3.5 font-medium active:scale-[0.98] transition-transform disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleAddExpense}
                    disabled={!amount || !selectedCategory || isSubmitting}
                    className="flex-1 bg-primary text-primary-foreground rounded-xl py-3.5 font-medium active:scale-[0.98] transition-transform disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Saving...
                      </>
                    ) : (
                      "Save"
                    )}
                  </button>
                </div>
              </div>
            )}


            {activeTab === "activity" && (
              <div className="mb-4">
                <div className="flex items-center gap-2">
                  <input
                    type="search"
                    value={filterSearch}
                    onChange={(e) => setFilterSearch(e.target.value)}
                    placeholder="Search merchant…"
                    autoComplete="off"
                    className="flex-1 min-w-0 bg-card border border-border text-foreground rounded-full py-2.5 px-4 focus:outline-none focus:ring-2 focus:ring-primary placeholder:text-muted-foreground"
                  />
                  <button
                    onClick={() => setShowFilters((open) => !open)}
                    className={cn(
                      "shrink-0 rounded-full px-4 py-2.5 text-sm font-semibold active:scale-95 transition-transform",
                      filtersActive ? "bg-primary text-primary-foreground" : "bg-secondary text-foreground"
                    )}
                  >
                    Filters{filtersActive ? " •" : ""}
                  </button>
                </div>
                {showFilters && (
                  <div className="mt-3 rounded-3xl border border-border bg-card p-4 space-y-4">
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground mb-2">Person</p>
                      <div className="flex flex-wrap gap-2">
                        <button onClick={() => setFilterPeople([])}
                          className={cn("rounded-full px-3 py-1.5 text-xs font-semibold active:scale-95 transition-transform", filterPeople.length === 0 ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground")}>
                          All
                        </button>
                        {[...SPENT_FOR_OPTIONS.map((o) => ({ value: o.value, label: `${o.emoji} ${o.value}` })), { value: "Untagged", label: "Untagged" }].map((option) => (
                          <button key={option.value} onClick={() => toggleFilter(filterPeople, setFilterPeople, option.value)}
                            className={cn("rounded-full px-3 py-1.5 text-xs font-semibold active:scale-95 transition-transform", filterPeople.includes(option.value) ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground")}>
                            {option.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground mb-2">Categories</p>
                      <div className="flex flex-wrap gap-2">
                        <button onClick={() => setFilterCategories([])}
                          className={cn("rounded-full px-3 py-1.5 text-xs font-semibold active:scale-95 transition-transform", filterCategories.length === 0 ? "bg-emerald-500 text-emerald-950" : "bg-secondary text-muted-foreground")}>
                          All
                        </button>
                        {categories.map((cat) => (
                          <button key={cat.name} onClick={() => toggleFilter(filterCategories, setFilterCategories, cat.name)}
                            className={cn("rounded-full px-3 py-1.5 text-xs font-semibold active:scale-95 transition-transform", filterCategories.includes(cat.name) ? "bg-emerald-500 text-emerald-950" : "bg-secondary text-muted-foreground")}>
                            {cat.name}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground mb-2">Payment</p>
                      <div className="flex flex-wrap gap-2">
                        <button onClick={() => setFilterPayments([])}
                          className={cn("rounded-full px-3 py-1.5 text-xs font-semibold active:scale-95 transition-transform", filterPayments.length === 0 ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground")}>
                          All
                        </button>
                        {availablePayments.map((method) => (
                          <button key={method} onClick={() => toggleFilter(filterPayments, setFilterPayments, method)}
                            className={cn("rounded-full px-3 py-1.5 text-xs font-semibold active:scale-95 transition-transform", filterPayments.includes(method) ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground")}>
                            {method}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground mb-2">Month range</p>
                      <div className="flex items-center gap-2">
                        <button onClick={() => { setFilterFromMonth(""); setFilterToMonth("") }}
                          className={cn("shrink-0 rounded-full px-3 py-2 text-xs font-semibold active:scale-95 transition-transform", !filterFromMonth && !filterToMonth ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground")}>
                          All
                        </button>
                        <select value={filterFromMonth} onChange={(e) => setFilterFromMonth(e.target.value)}
                          className="flex-1 min-w-0 bg-secondary text-foreground rounded-xl py-2.5 px-3 appearance-none">
                          <option value="">From…</option>
                          {availableMonths.map((month) => (
                            <option key={month} value={month}>
                              {new Date(`${month}-02`).toLocaleDateString("en-US", { month: "short", year: "numeric" })}
                            </option>
                          ))}
                        </select>
                        <span className="text-muted-foreground text-sm">to</span>
                        <select value={filterToMonth} onChange={(e) => setFilterToMonth(e.target.value)}
                          className="flex-1 min-w-0 bg-secondary text-foreground rounded-xl py-2.5 px-3 appearance-none">
                          <option value="">To…</option>
                          {availableMonths.map((month) => (
                            <option key={month} value={month}>
                              {new Date(`${month}-02`).toLocaleDateString("en-US", { month: "short", year: "numeric" })}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button onClick={() => setFilterSort(filterSort === "newest" ? "largest" : "newest")}
                        className="rounded-full bg-secondary px-3 py-1.5 text-xs font-semibold text-foreground active:scale-95 transition-transform">
                        Sort: {filterSort === "newest" ? "Newest" : "Largest"}
                      </button>
                      <button onClick={exportFilteredCsv}
                        className="rounded-full bg-secondary px-3 py-1.5 text-xs font-semibold text-emerald-300 active:scale-95 transition-transform">
                        Export CSV
                      </button>
                      {filtersActive && (
                        <button onClick={clearFilters}
                          className="ml-auto rounded-full px-3 py-1.5 text-xs font-semibold text-red-400 active:scale-95 transition-transform">
                          Clear all
                        </button>
                      )}
                    </div>
                  </div>
                )}
                {filtersActive && (
                  <p className="mt-3 text-sm text-muted-foreground">
                    <span className="font-bold text-emerald-400">${filteredTotal.toFixed(2)}</span>
                    {" "}across {filteredExpenses.length} charge{filteredExpenses.length === 1 ? "" : "s"}
                    {filteredExpenses.length > 0 && <> · avg ${(filteredTotal / filteredExpenses.length).toFixed(2)}</>}
                  </p>
                )}
              </div>
            )}

            {/* Recent Transactions */}
            <div className="pb-8">
              <h2 className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground mb-3">{activeTab === "home" ? "Recent" : filtersActive ? "Filtered" : "All charges"}</h2>
              {isLoadingExpenses ? (
                <div className="flex justify-center py-8">
                  <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
                </div>
              ) : expenses.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground bg-card rounded-2xl border border-border">
                  <p>No expenses yet.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {(activeTab === "home" ? expenses.slice(0, 5) : filteredExpenses.slice(0, visibleExpenseCount)).map((expense) => {
                    const catInfo = getCategoryInfo(expense.category)
                    const Icon = catInfo.icon

                    return (
                      <div
                        key={expense.id}
                        className="bg-card rounded-2xl px-3.5 py-3 flex items-center gap-3 border border-border group"
                      >
                        <div className={cn("w-11 h-11 rounded-full flex items-center justify-center shrink-0", catInfo.color)}>
                          <Icon className="w-5 h-5" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-foreground truncate">{expense.merchant}</p>
                          <p className="text-[13px] text-muted-foreground truncate">
                            {expense.category} · {spentForLabel(expense.spentFor)} · {formatDate(expense.date)}
                          </p>
                          {(expense.expectedCredit || 0) > 0 && (
                            <p className="text-xs text-emerald-500">
                              💳 ${expense.expectedCredit!.toFixed(2)} Amex credit expected
                              {expense.statementAmount ? ` on $${expense.statementAmount.toFixed(2)}` : ""}
                            </p>
                          )}
                          {(expense.owedAmount || 0) > 0 && (
                            <p className={cn("text-xs", expense.owedStatus === "Settled" ? "text-emerald-500" : "text-orange-400")}>
                              🤞 ${expense.owedAmount!.toFixed(2)}{" "}
                              {expense.owedStatus === "Settled" ? "paid back" : "owed to you"}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <span className={cn("font-semibold", expense.amount < 0 ? "text-green-500" : "text-foreground")}>
                            {expense.amount === 0 ? "$0.00" : `${expense.amount < 0 ? "+" : "-"}$${Math.abs(expense.amount).toFixed(2)}`}
                          </span>
                          <button
                            onClick={() => handleDeleteExpense(expense.id)}
                            className="opacity-60 sm:opacity-0 sm:group-hover:opacity-100 p-2.5 -m-1 hover:bg-destructive/20 rounded-lg transition-all"
                            aria-label="Delete expense"
                          >
                            <Trash2 className="w-4 h-4 text-destructive" />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                  {activeTab === "home" && expenses.length > 5 && (
                    <button
                      onClick={() => setActiveTab("activity")}
                      className="w-full rounded-2xl bg-secondary py-3 text-sm font-semibold text-secondary-foreground active:scale-[0.98] transition-transform"
                    >
                      See all activity
                    </button>
                  )}
                  {activeTab === "activity" && visibleExpenseCount < filteredExpenses.length && (
                    <button
                      onClick={() => setVisibleExpenseCount((count) => count + 20)}
                      className="w-full rounded-xl bg-secondary py-3 text-sm font-medium text-secondary-foreground transition-colors hover:bg-secondary/80"
                    >
                      Show more ({filteredExpenses.length - visibleExpenseCount} remaining)
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        ) : (
          <SpendingDashboard expenses={expenses} tracking={tracking} />
        )}
      </div>

      <AlertDialog open={!!expenseToDelete} onOpenChange={(open) => !open && !isDeleting && setExpenseToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Expense?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete this expense from your Notion database. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); confirmDelete(); }} disabled={isDeleting} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {isDeleting ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Bottom Tab Bar */}
      <div className="fixed bottom-0 left-0 right-0 z-40 bg-card/95 backdrop-blur border-t border-border px-4 pt-2 safe-area-pb">
        <div className="max-w-md mx-auto flex items-end justify-around">
          {([
            { id: "home", label: "Home", icon: Home },
            { id: "activity", label: "Activity", icon: Receipt },
          ] as const).map((tab) => {
            const Icon = tab.icon
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "flex min-h-[52px] flex-1 flex-col items-center justify-center gap-1 px-4 py-2 rounded-xl transition-colors active:scale-95",
                  activeTab === tab.id ? "text-primary" : "text-muted-foreground"
                )}
              >
                <Icon className="w-6 h-6" />
                <span className="text-xs font-semibold">{tab.label}</span>
              </button>
            )
          })}
          <button
            onClick={() => {
              setActiveTab("activity")
              setShowForm(true)
            }}
            aria-label="Add expense"
            className="mx-1 mb-1 flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg shadow-amber-500/25 active:scale-95 transition-transform"
          >
            <Plus className="w-6 h-6" />
          </button>
          <button
            onClick={() => setActiveTab("insights")}
            className={cn(
              "flex min-h-[52px] flex-1 flex-col items-center justify-center gap-1 px-4 py-2 rounded-xl transition-colors active:scale-95",
              activeTab === "insights" ? "text-primary" : "text-muted-foreground"
            )}
          >
            <BarChart3 className="w-6 h-6" />
            <span className="text-xs font-semibold">Insights</span>
          </button>
        </div>
      </div>


      {/* Who owes you */}
      <Sheet open={showOwed} onOpenChange={setShowOwed}>
        <SheetContent side="bottom" className="rounded-t-3xl px-4 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-6 max-h-[92dvh] overflow-y-auto overscroll-contain">
          <div className="w-12 h-1 bg-muted rounded-full mx-auto mb-4" />
          <SheetHeader className="p-0 mb-5">
            <SheetTitle className="text-xl">🤞 Who owes you</SheetTitle>
            <SheetDescription>
              {budget.owed.count > 0
                ? `$${budget.owed.total.toFixed(2)} outstanding across ${budget.owed.count} ${budget.owed.count === 1 ? "entry" : "entries"}`
                : "Nobody owes you anything right now."}
            </SheetDescription>
          </SheetHeader>
          {budget.owedByPerson.length > 0 && (
            <div className="flex flex-wrap gap-2 mb-4">
              {budget.owedByPerson.map((person) => (
                <span key={person.name} className="rounded-full bg-secondary px-3 py-1.5 text-xs font-semibold text-emerald-300">
                  {person.name}: ${person.total.toFixed(2)}
                </span>
              ))}
            </div>
          )}
          <div className="space-y-2">
            {expenses
              .filter((expense) => expense.owedStatus === "Outstanding" && (expense.owedAmount || 0) > 0)
              .map((expense) => (
                <div key={expense.id} className="flex items-center gap-3 rounded-2xl border border-border bg-card px-3.5 py-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-sm font-extrabold text-emerald-300">
                    {(expense.owedBy || "?").charAt(0)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="truncate font-medium text-foreground">{expense.owedBy || "Friends"}</p>
                    <p className="truncate text-[13px] text-muted-foreground">
                      {expense.merchant} · {formatDate(expense.date)}
                    </p>
                  </div>
                  <span className="font-bold text-emerald-400">${(expense.owedAmount || 0).toFixed(2)}</span>
                  <button
                    onClick={() => settleOwedInApp(expense.id)}
                    disabled={settlingId === expense.id}
                    className="shrink-0 rounded-full bg-emerald-500 px-3 py-1.5 text-xs font-bold text-emerald-950 active:scale-95 transition-transform disabled:opacity-50"
                  >
                    {settlingId === expense.id ? "…" : "Settle"}
                  </button>
                </div>
              ))}
          </div>
          <p className="mt-4 text-xs text-muted-foreground">
            Tap Settle when paid, settle in Telegram with “settled kush 5”, or a matching Venmo payment settles it automatically.
          </p>
        </SheetContent>
      </Sheet>

      {/* Confirmation Bottom Sheet */}
      <Sheet open={showConfirmSheet} onOpenChange={setShowConfirmSheet}>
        <SheetContent side="bottom" className="rounded-t-3xl px-4 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-6 max-h-[92dvh] overflow-y-auto overscroll-contain">
          <div className="w-12 h-1 bg-muted rounded-full mx-auto mb-4" />
          <SheetHeader className="p-0 mb-5">
            <SheetTitle className="text-xl">Confirm Expense</SheetTitle>
            <SheetDescription>Review and edit the scanned details</SheetDescription>
          </SheetHeader>

          {receiptImage && (
            <div className="mb-5">
              <img
                src={receiptImage}
                alt="Scanned receipt"
                className="w-full h-32 object-cover rounded-xl opacity-60"
              />
            </div>
          )}

          <div className="space-y-4">
            <div>
              <label className="text-xs uppercase tracking-wide text-muted-foreground mb-2 block">Amount</label>
              <div className="relative">
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-xl text-muted-foreground">$</span>
                <input
                  type="number"
                  inputMode="decimal"
                  value={confirmAmount}
                  onChange={(e) => setConfirmAmount(e.target.value)}
                  className="w-full bg-secondary text-foreground text-xl font-semibold rounded-xl py-3.5 pl-10 pr-4 focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>
            </div>

            <div>
              <label className="text-xs uppercase tracking-wide text-muted-foreground mb-2 block">Merchant</label>
              <input
                type="text"
                value={confirmMerchant}
                onChange={(e) => setConfirmMerchant(e.target.value)}
                className="w-full bg-secondary text-foreground rounded-xl py-3.5 px-4 focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>

            {confirmDate && (
              <div>
                <label className="text-xs uppercase tracking-wide text-muted-foreground mb-2 block">Date</label>
                <div className="flex items-center gap-3 bg-secondary rounded-xl py-3.5 px-4">
                  <Calendar className="w-5 h-5 text-muted-foreground" />
                  <span className="text-foreground">
                    {confirmDate.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}
                  </span>
                </div>
              </div>
            )}

            <div>
              <label className="text-xs uppercase tracking-wide text-muted-foreground mb-2 block">Category</label>
              <div className="grid grid-cols-4 gap-2">
                {categories.map((cat) => {
                  const Icon = cat.icon
                  return (
                    <button
                      key={cat.name}
                      onClick={() => setConfirmCategory(cat.name)}
                      className={cn(
                        "flex min-h-[64px] flex-col items-center justify-center gap-1.5 px-1 py-3 rounded-xl transition-all active:scale-95",
                        confirmCategory === cat.name
                          ? "bg-primary text-primary-foreground"
                          : "bg-secondary text-muted-foreground"
                      )}
                    >
                      <Icon className="w-5 h-5" />
                      <span className="w-full truncate text-center text-[10px] font-medium leading-tight">{cat.name}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            <div>
              <label className="text-xs uppercase tracking-wide text-muted-foreground mb-2 block">Payment Method</label>
              <div className="flex gap-2">
                {["Card", "Cash", "Venmo"].map((method) => (
                  <button
                    key={method}
                    onClick={() => setConfirmPaymentMethod(method)}
                    className={cn(
                      "flex-1 py-2.5 rounded-xl text-sm font-medium transition-all active:scale-95",
                      confirmPaymentMethod === method
                        ? "bg-primary text-primary-foreground"
                        : "bg-secondary text-muted-foreground"
                    )}
                  >
                    {method}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs uppercase tracking-wide text-muted-foreground mb-2 block">Spent For</label>
              <SpentForPicker value={confirmSpentFor} onChange={setConfirmSpentFor} />
            </div>

            <div>
              <label className="text-xs uppercase tracking-wide text-muted-foreground mb-2 block">Notes (optional)</label>
              <input
                type="text"
                value={confirmNotes}
                onChange={(e) => setConfirmNotes(e.target.value)}
                placeholder="Add a note..."
                className="w-full bg-secondary text-foreground rounded-xl py-3.5 px-4 focus:outline-none focus:ring-2 focus:ring-primary placeholder:text-muted-foreground"
              />
            </div>
          </div>

          <div className="flex gap-3 mt-6">
            <button
              onClick={handleCancelScan}
              disabled={isSubmitting}
              className="flex-1 bg-secondary text-secondary-foreground rounded-xl py-4 font-medium active:scale-[0.98] transition-transform disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              onClick={handleConfirmExpense}
              disabled={!confirmAmount || !confirmCategory || isSubmitting}
              className="flex-1 bg-primary text-primary-foreground rounded-xl py-4 font-medium active:scale-[0.98] transition-transform disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Check className="w-5 h-5" />
                  Confirm
                </>
              )}
            </button>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
