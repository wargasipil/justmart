import { Stack, Text } from "@chakra-ui/react";
import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react";

import AccountSelect from "./AccountSelect";
import { FinanceService } from "../gen/finance_iface/v1/finance_connect";
import { FIN_ACCOUNTS, filterAccounts } from "../routes/dev/financeFixtures";
import { storyDocs } from "../routes/dev/storyDocs";
import { Emitted } from "../routes/dev/storyDecorators";
import { mockApi, mockRpc } from "../routes/dev/storyMocks";

// MOCKED like ManufacturerSelect (not needs-backend): SearchAccounts is
// answered as a FUNCTION of the request over the story ledger, with the
// server's own predicate — active accounts only, name / provider / number
// match, cash first — so the picker always shows its real job.

/** SearchAccounts as the server answers it: active only, matched, ordered. */
const searchHandler = mockRpc(FinanceService, "searchAccounts", (req) => ({
  accounts: filterAccounts(FIN_ACCOUNTS, { query: req.query, includeArchived: req.includeArchived }).slice(
    0,
    req.limit || 20,
  ),
}));

/** What a pre-set value resolves its trigger label through (archived included). */
const resolveHandler = mockRpc(FinanceService, "resolveAccounts", (req) => ({
  accounts: FIN_ACCOUNTS.filter((a) => req.ids.includes(a.id)).map((a) => ({
    id: a.id,
    name: a.name,
    type: a.type,
    status: a.status,
  })),
}));

const meta = {
  title: "components/selects/AccountSelect",
  component: AccountSelect,
  parameters: {
    ...storyDocs("account-select"),
    msw: mockApi(searchHandler, resolveHandler),
  },
  tags: ["autodocs"],
  argTypes: {
    size: { control: "inline-radio", options: ["xs", "sm", "md", "lg"] },
    onChange: { control: false },
    onSelectItem: { control: false },
  },
  args: { value: "" },
  render: (args) => {
    function Demo() {
      const [value, setValue] = useState(args.value);
      const [label, setLabel] = useState("");
      return (
        <Stack gap={2} maxW="360px">
          <AccountSelect
            {...args}
            value={value}
            onChange={setValue}
            onSelectItem={(a) => setLabel(a?.name ?? "")}
          />
          <Emitted>{value}</Emitted>
          {label ? (
            <Text fontSize="xs" color="fg.muted">
              onSelectItem → {label}
            </Text>
          ) : null}
        </Stack>
      );
    }
    return <Demo />;
  },
} satisfies Meta<typeof AccountSelect>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * Open it: the six active accounts, cash boxes first, each row a type glyph,
 * the name over bank · number, and the current balance on the right (OVO Toko
 * in red — it is below zero). Kas Lama is archived, so it is never offered.
 * Type "bca" or a number to filter.
 */
export const Default: Story = {};

/**
 * A pre-set value (a warehouse's saved cash account): the trigger resolves its
 * own name through ResolveAccounts — no raw UUID. The × clears it to "".
 */
export const Preset: Story = { args: { value: "acc-kas-main" } };

/**
 * The transfer dialog's shape: `excludeId` drops the source account, so the
 * owner cannot pick the same account on both sides.
 */
export const ExcludingSource: Story = { args: { excludeId: "acc-kas-main" } };

/** Read-only, label resolved. */
export const ReadOnly: Story = { args: { value: "acc-bca", disabled: true } };
