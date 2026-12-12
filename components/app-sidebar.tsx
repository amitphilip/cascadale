"use client"

import { useEffect } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { CaretUpDownIcon } from "@phosphor-icons/react"

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
  SidebarRail,
} from "@/components/ui/sidebar"
import { OpenClaudeButton } from "@/components/open-claude"
import { AccountMenu, Avatar } from "@/components/account-menu"
import { HideValuesSidebarButton } from "@/components/hide-values-toggle"
import { LogoMark } from "@/components/logo"
import { inSection, NAV } from "@/lib/nav"

export function AppSidebar({
  uncategorized,
  name,
  email,
  valuesHidden,
}: {
  uncategorized: number
  name: string
  email: string | null
  valuesHidden: boolean
}) {
  const pathname = usePathname()
  const { setOpenMobile } = useSidebar()

  // close the mobile drawer after navigating
  useEffect(() => {
    setOpenMobile(false)
  }, [pathname, setOpenMobile])

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              render={<Link href="/" onClick={() => setOpenMobile(false)} />}
            >
              <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground shadow-sm">
                <LogoMark className="size-5" />
              </div>
              <div className="grid flex-1 text-left leading-tight">
                <span className="truncate font-heading text-base font-semibold">
                  Cascadale
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  Personal finances
                </span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup className="pt-3">
          <SidebarGroupContent>
            <SidebarMenu>
              {NAV.map((item) => (
                <SidebarMenuItem key={item.href}>
                  <SidebarMenuButton
                    isActive={inSection(item, pathname)}
                    tooltip={item.label}
                    className="h-9 text-sidebar-foreground/75 data-active:font-medium data-active:text-sidebar-foreground data-active:shadow-card data-active:[&>svg]:text-sidebar-primary"
                    render={
                      <Link
                        href={item.href}
                        onClick={() => setOpenMobile(false)}
                      />
                    }
                  >
                    <item.icon />
                    <span>{item.label}</span>
                  </SidebarMenuButton>
                  {item.href === "/spending" && uncategorized > 0 && (
                    <SidebarMenuBadge title="Uncategorized transactions">
                      {uncategorized}
                    </SidebarMenuBadge>
                  )}
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup className="pt-0">
          <SidebarGroupContent>
            <OpenClaudeButton />
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <HideValuesSidebarButton hidden={valuesHidden} />
          </SidebarMenuItem>
          <SidebarMenuItem>
            <AccountMenu
              name={name}
              email={email}
              side="right"
              align="end"
              trigger={<SidebarMenuButton size="lg" tooltip={`${name}: settings and sign out`} />}
            >
              <Avatar name={name} />
              <span className="grid min-w-0 flex-1 text-left leading-tight">
                <span className="truncate text-sm font-medium">{name}</span>
                <span className="truncate text-xs text-muted-foreground">Settings</span>
              </span>
              <CaretUpDownIcon className="ml-auto text-muted-foreground" />
            </AccountMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
