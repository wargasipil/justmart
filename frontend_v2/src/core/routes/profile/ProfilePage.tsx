import { Button, Stack } from "@chakra-ui/react";
import { AppShell, PageHeader } from "@wargasipil/san-ui-kit";
import { BookOpenTextIcon, LogOutIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { manualHome } from "../../app/manual";
import { useAuth } from "../../lib/auth";
import { usePack } from "../../pack/active";
import { AccountCard } from "./parts/AccountCard";
import { PasswordDialog } from "./parts/PasswordDialog";
import { PreferencesCard } from "./parts/PreferencesCard";
import { SecurityCard } from "./parts/SecurityCard";
import { WarehouseCard } from "./parts/WarehouseCard";

// Profil saya (/profile), opened from the account menu and the phone's Akun:
// one column of white cards, no section menu (design D11, prof_1.png).
// Akun: the photo with Ganti foto, the name, email and role read-only with a
// note on who changes them. Gudang: the user's default warehouse, saved on
// the server (only with more than one). Preferensi: this device only, applied
// and saved on change. Keamanan: Ganti kata sandi and the signed-in devices with
// Keluar dari semua. Phones: the same cards and a red Keluar at the end.
export default function ProfilePage() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState(false);
  const manual = manualHome(usePack());
  const k = "v2.profile.";

  return (
    <AppShell.Page width="form" mx="0" account title={t(`${k}title`)}>
      <PageHeader.Root>
        <PageHeader.Title>{t(`${k}title`)}</PageHeader.Title>
        <PageHeader.Description>{t(`${k}description`)}</PageHeader.Description>
      </PageHeader.Root>
      <Stack gap="4">
        {user && <AccountCard user={user} />}
        <WarehouseCard />
        <PreferencesCard />
        <SecurityCard onPassword={() => setPassword(true)} />
        {/* Phones: Panduan here (desktop has it at the foot of the menu). */}
        {manual && (
          <Button asChild display={{ base: "flex", md: "none" }} variant="outline" bg="surface" w="full">
            <a href={manual} target="_blank" rel="noopener" data-testid="profile-manual">
              <BookOpenTextIcon aria-hidden="true" />
              {t("v2.manual.menu")}
            </a>
          </Button>
        )}
        <Button
          display={{ base: "flex", md: "none" }}
          variant="outline"
          colorPalette="red"
          bg="surface"
          w="full"
          onClick={async () => {
            await logout();
            navigate("/login", { replace: true });
          }}
        >
          <LogOutIcon aria-hidden="true" />
          {t(`${k}signOut`)}
        </Button>
      </Stack>
      <PasswordDialog open={password} onOpenChange={(d) => setPassword(d.open)} userId={user?.id ?? ""} />
    </AppShell.Page>
  );
}
