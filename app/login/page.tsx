"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Lock, Loader2, ArrowRight, ScanFace } from "lucide-react"
import { startAuthentication, startRegistration } from "@simplewebauthn/browser"
import { useToast } from "@/hooks/use-toast"

export default function LoginPage() {
  const [passphrase, setPassphrase] = useState("")
  const [isLoading, setIsLoading] = useState(false)
  const [hasPasskey, setHasPasskey] = useState(false)
  const [offerPasskey, setOfferPasskey] = useState(false)

  useEffect(() => {
    fetch("/api/auth/passkey")
      .then((res) => res.json())
      .then((data) => setHasPasskey(Boolean(data.hasPasskey)))
      .catch(() => {})
  }, [])

  const goHome = () => {
    router.push("/")
    router.refresh()
  }

  const handleFaceId = async () => {
    setIsLoading(true)
    try {
      const optionsRes = await fetch("/api/auth/passkey", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "login-options" }),
      })
      const optionsData = await optionsRes.json()
      if (!optionsData.success) throw new Error(optionsData.error || "No passkey yet")
      const response = await startAuthentication({ optionsJSON: optionsData.options })
      const verifyRes = await fetch("/api/auth/passkey", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "login-verify", response }),
      })
      const verifyData = await verifyRes.json()
      if (!verifyData.success) throw new Error(verifyData.error || "Face ID failed")
      goHome()
    } catch (error: any) {
      toast({ title: "Face ID didn't work", description: error.message || "Use your passphrase.", variant: "destructive" })
    } finally {
      setIsLoading(false)
    }
  }

  const handleRegisterPasskey = async () => {
    setIsLoading(true)
    try {
      const optionsRes = await fetch("/api/auth/passkey", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "register-options" }),
      })
      const optionsData = await optionsRes.json()
      if (!optionsData.success) throw new Error(optionsData.error || "Could not start setup")
      const response = await startRegistration({ optionsJSON: optionsData.options })
      const verifyRes = await fetch("/api/auth/passkey", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "register-verify", response }),
      })
      const verifyData = await verifyRes.json()
      if (!verifyData.success) throw new Error(verifyData.error || "Setup failed")
      toast({ title: "Face ID is on", description: "Next time, just glance to unlock." })
      goHome()
    } catch (error: any) {
      toast({ title: "Face ID setup skipped", description: error.message || "You can set it up next unlock.", variant: "destructive" })
      goHome()
    } finally {
      setIsLoading(false)
    }
  }
  const router = useRouter()
  const { toast } = useToast()

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!passphrase) return

    setIsLoading(true)

    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ passphrase }),
      })

      const data = await res.json()

      if (res.ok && data.success) {
        if (!hasPasskey && window.PublicKeyCredential) {
          setOfferPasskey(true)
          setIsLoading(false)
          return
        }
        goHome()
      } else {
        toast({
          title: "Access Denied",
          description: data.error || "Invalid passphrase.",
          variant: "destructive",
        })
        setPassphrase("")
      }
    } catch (error) {
      toast({
        title: "Error",
        description: "Something went wrong. Please try again.",
        variant: "destructive",
      })
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="min-h-dvh bg-background flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center mb-8">
          <div className="w-16 h-16 bg-primary/10 rounded-2xl flex items-center justify-center mb-4">
            <Lock className="w-8 h-8 text-primary" />
          </div>
          <h1 className="text-2xl font-bold text-foreground">Expense Tracker</h1>
          <p className="text-muted-foreground text-sm mt-1">Enter passphrase to access</p>
        </div>

        {offerPasskey ? (
          <div className="space-y-3">
            <button
              onClick={handleRegisterPasskey}
              disabled={isLoading}
              className="w-full bg-primary text-primary-foreground rounded-2xl py-4 flex items-center justify-center gap-2 font-semibold active:scale-[0.98] transition-transform disabled:opacity-50"
            >
              {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : <ScanFace className="w-5 h-5" />}
              Set up Face ID unlock
            </button>
            <button
              onClick={goHome}
              disabled={isLoading}
              className="w-full bg-secondary text-foreground rounded-2xl py-3.5 font-medium active:scale-[0.98] transition-transform disabled:opacity-50"
            >
              Not now
            </button>
          </div>
        ) : (
        <form onSubmit={handleLogin} className="space-y-4">
          <div>
            <input
              type="password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder="Passphrase"
              autoComplete="current-password"
              enterKeyHint="go"
              className="w-full bg-secondary text-foreground text-base rounded-2xl py-4 px-5 focus:outline-none focus:ring-2 focus:ring-primary text-center tracking-widest placeholder:tracking-normal"
              disabled={isLoading}
              autoFocus
            />
          </div>
          <button
            type="submit"
            disabled={!passphrase || isLoading}
            className="w-full bg-primary text-primary-foreground rounded-2xl py-4 flex items-center justify-center gap-2 font-medium active:scale-[0.98] transition-transform disabled:opacity-50"
          >
            {isLoading ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <>
                Unlock
                <ArrowRight className="w-5 h-5" />
              </>
            )}
          </button>
          {hasPasskey && (
            <button
              type="button"
              onClick={handleFaceId}
              disabled={isLoading}
              className="w-full bg-secondary text-foreground rounded-2xl py-4 flex items-center justify-center gap-2 font-semibold active:scale-[0.98] transition-transform disabled:opacity-50"
            >
              <ScanFace className="w-5 h-5 text-emerald-400" />
              Unlock with Face ID
            </button>
          )}
        </form>
        )}
      </div>
    </div>
  )
}
