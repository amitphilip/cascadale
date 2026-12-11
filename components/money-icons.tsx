import {
  AirplaneIcon,
  BankIcon,
  BriefcaseIcon,
  CarIcon,
  ChartLineUpIcon,
  CoinsIcon,
  CreditCardIcon,
  FilmStripIcon,
  FirstAidKitIcon,
  ForkKnifeIcon,
  GiftIcon,
  GraduationCapIcon,
  HouseIcon,
  LightningIcon,
  PercentIcon,
  PiggyBankIcon,
  QuestionIcon,
  ReceiptIcon,
  ArrowsClockwiseIcon,
  ShieldCheckIcon,
  ShoppingBagIcon,
  ShoppingCartIcon,
  TagIcon,
  WalletIcon,
} from "@phosphor-icons/react/ssr"
import type { Icon } from "@phosphor-icons/react"

import type { AccountType } from "@/lib/db/schema"

/** Words in a category's name, and the icon they suggest; the first match wins. */
const CATEGORY_ICONS: [RegExp, Icon][] = [
  [/grocer|supermarket|food/i, ShoppingCartIcon],
  [/dining|eat|restaurant|takeaway|cafe|coffee/i, ForkKnifeIcon],
  [/transport|fuel|petrol|car|parking|bus/i, CarIcon],
  [/hous|rent|mortgage|home/i, HouseIcon],
  [/utilit|power|electric|water|internet|phone/i, LightningIcon],
  [/health|medical|doctor|pharma|dental/i, FirstAidKitIcon],
  [/travel|holiday|flight|getaway/i, AirplaneIcon],
  [/shopping|clothes|clothing/i, ShoppingBagIcon],
  [/insurance/i, ShieldCheckIcon],
  [/entertain|fun|movie/i, FilmStripIcon],
  [/subscri/i, ArrowsClockwiseIcon],
  [/educat|school|course/i, GraduationCapIcon],
  [/fee|charge|bank/i, BankIcon],
  [/tax/i, ReceiptIcon],
  [/gift|donat|charity/i, GiftIcon],
  [/salary|wage|pay/i, BriefcaseIcon],
  [/interest|dividend/i, PercentIcon],
  [/income/i, CoinsIcon],
  [/uncategori/i, QuestionIcon],
]

/** An icon for a category, from its name; a tag when nothing fits. */
export function categoryIcon(name: string): Icon {
  return CATEGORY_ICONS.find(([re]) => re.test(name))?.[1] ?? TagIcon
}

const ACCOUNT_ICONS: Record<AccountType, Icon> = {
  checking: WalletIcon,
  savings: PiggyBankIcon,
  credit_card: CreditCardIcon,
  credit_line: CreditCardIcon,
  investment: ChartLineUpIcon,
  loan: BankIcon,
  cash: CoinsIcon,
  other: WalletIcon,
}

export function accountIcon(type: AccountType): Icon {
  return ACCOUNT_ICONS[type]
}
