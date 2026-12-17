import type { Metadata } from 'next'
import { GeistSans } from 'geist/font/sans'
import { GeistMono } from 'geist/font/mono'
import { Analytics } from '@vercel/analytics/next'
import { QueryProvider } from '@/components/providers/query-provider'
import { StoreHydration } from '@/components/providers/store-hydration'
import { FloatingChatWidget } from '@/components/chat/floating-chat-widget'
import { SubscriptionGuard } from '@/components/auth/subscription-guard'
import { WaterAccessGuard } from '@/components/auth/water-access-guard'
import { HotelAccessGuard } from '@/components/auth/hotel-access-guard'
import { SetupAccessGuard } from '@/components/auth/setup-access-guard'
import { CompanyTypeGuard } from '@/components/auth/company-type-guard'
import { PageAccessGuard } from '@/components/auth/page-access-guard'
import { PartnershipSetupGuard } from '@/components/auth/partnership-setup-guard'
import { Toaster } from '@/components/ui/toaster'
import { SessionProvider } from '@/components/session/session-provider'
import { TransactionImpactDrawer } from '@/components/transaction-impact/impact-drawer'
import { NumberInputWheelGuard } from '@/components/providers/number-input-wheel-guard'
import './globals.css'

export const metadata: Metadata = {
  title: 'VisibilityCore',
  description: 'Farm Management System',
  generator: 'VisibilityCore',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const enableVercelAnalytics = process.env.NEXT_PUBLIC_ENABLE_ANALYTICS === 'true'

  return (
    <html lang="en" suppressHydrationWarning>
      <body className={`font-sans ${GeistSans.variable} ${GeistMono.variable}`} suppressHydrationWarning>
        <QueryProvider>
          <StoreHydration />
          <NumberInputWheelGuard />
          <SubscriptionGuard />
          <WaterAccessGuard />
          <HotelAccessGuard />
          <SetupAccessGuard />
          <CompanyTypeGuard />
          <PartnershipSetupGuard />
          <PageAccessGuard>{children}</PageAccessGuard>
          {/* 628: the one "View impact" drawer, opened from any page's row actions. */}
          <TransactionImpactDrawer />
          <FloatingChatWidget />
          <Toaster />
          <SessionProvider />
        </QueryProvider>
        {enableVercelAnalytics ? <Analytics /> : null}
      </body>
    </html>
  )
}
