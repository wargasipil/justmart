import { chakra, Text } from "@chakra-ui/react";
import { ChevronRightIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { useLang } from "../../suppliers/format";
import { count, K, shortMoney } from "../format";
import type { Todo, Tone } from "../model/dashboard";

const RouterLink = chakra(Link);

// The dot of each tone: red is urgent, amber soon, indigo information.
const dot: Record<Tone, string> = { urgent: "red.solid", soon: "orange.solid", info: "brand.solid" };

// TodoList is "Perlu tindakan" / "Untuk shift ini": one line per to-do, the
// urgent ones first, each with its dot, its figure and a link to the page
// where it is handled.
export function TodoList({ todos, loading = false }: { todos: readonly Todo[]; loading?: boolean }) {
  const { t } = useTranslation();
  const lang = useLang();
  if (todos.length === 0) {
    return (
      <Text textStyle="sm" color="ink.muted" data-testid="todo-list">
        {loading ? "" : t(`${K}todo.none`)}
      </Text>
    );
  }
  return (
    <chakra.ul listStyleType="none" m="0" p="0" data-testid="todo-list">
      {todos.map((todo, i) => {
        const v = todo.value;
        const value = "count" in v ? count(v.count, lang) : shortMoney(t, v.money, lang);
        return (
          <chakra.li key={todo.id} borderTopWidth={i === 0 ? "0" : "1px"} borderColor="border">
            <RouterLink
              to={todo.href}
              display="flex"
              alignItems="center"
              gap="2.5"
              py="2.5"
              color="ink"
              textStyle="sm"
              _hover={{ bg: "bg.muted" }}
              data-tone={todo.tone}
              data-testid={`todo-${todo.id}`}
            >
              <chakra.span boxSize="2" rounded="full" flexShrink="0" bg={dot[todo.tone]} aria-hidden />
              <chakra.span flex="1" minW="0">
                {t(`${K}todo.${todo.id}`)}
              </chakra.span>
              <chakra.span fontWeight="semibold" fontVariantNumeric="tabular-nums">
                {value}
              </chakra.span>
              <ChevronRightIcon size={16} aria-hidden />
            </RouterLink>
          </chakra.li>
        );
      })}
    </chakra.ul>
  );
}
