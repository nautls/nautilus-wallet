import { computed } from "vue";
import { isEqual } from "es-toolkit";
import { useI18n } from "vue-i18n";
import { useAppStore } from "@/stores/appStore";
import { useToast } from "@/components/ui/toast";
import {
  fetchNameService,
  findConflict,
  findNameServices,
  ManifestError,
  NameResolution,
  NameService,
  ResolutionError,
  resolveName
} from "@/chains/ergo/services/nameService";
import { log } from "@/common/logger";

/**
 * The name services the user enabled, and name resolution through them. Each is used as it was
 * when the user acknowledged it, until they update it and acknowledge what changed.
 */
export function useNameServices() {
  const app = useAppStore();
  const { t } = useI18n();
  const { toast } = useToast();

  const services = computed(() => app.settings.nameServices);

  function isEnabled(origin: string): boolean {
    return services.value.some((s) => s.origin === origin);
  }

  /**
   * Enables `service`, or replaces the enabled one of the same origin. If it conflicts with
   * another one, nothing changes and that one is returned.
   */
  function enable(service: NameService): NameService | undefined {
    const conflict = findConflict(service, services.value);
    if (conflict) return conflict;

    app.settings.nameServices = isEnabled(service.origin)
      ? services.value.map((s) => (s.origin === service.origin ? service : s))
      : [...services.value, service];
  }

  function disable(origin: string) {
    app.settings.nameServices = services.value.filter((s) => s.origin !== origin);
  }

  function disableUnusable(service: NameService) {
    disable(service.origin);
    toast({
      title: t("nameService.disabledTitle", { service: service.name }),
      description: t("nameService.disabledDesc"),
      variant: "destructive"
    });
  }

  /**
   * Reads the manifest of an enabled service again, and disables the service if it can no longer
   * be used.
   *
   * @returns the changed service, for the user to acknowledge before it's enabled.
   */
  async function checkUpdate(stored: NameService): Promise<NameService | undefined> {
    let fresh: NameService;
    try {
      fresh = await fetchNameService(stored.origin);
    } catch (e) {
      log.error(e);
      if (!isEnabled(stored.origin)) return;

      const code = e instanceof ManifestError ? e.code : "unreachable";
      if (code !== "unreachable" && code !== "malformed") {
        disableUnusable(stored);
        return;
      }

      toast({
        title: t("nameService.updateFailed", { service: stored.name }),
        description: t("nameService.updateFailedDesc"),
        variant: "destructive"
      });
      return;
    }

    // it may have been disabled or updated meanwhile, from this page or another
    const current = services.value.find((s) => s.origin === stored.origin);
    if (!current) return;
    if (findConflict(fresh, services.value)) {
      disableUnusable(current);
      return;
    }
    if (!isEqual(fresh, { ...current, affixes: [...current.affixes] })) return fresh;

    toast({ title: t("nameService.upToDate", { service: current.name }) });
  }

  function isName(input: string): boolean {
    return findNameServices(input, services.value).length > 0;
  }

  /** Resolves `name` through the one service that claims it, or throws a `ResolutionError`. */
  async function resolve(name: string): Promise<NameResolution> {
    const owners = findNameServices(name, services.value);
    if (owners.length > 1) throw new ResolutionError("ambiguous");
    if (!owners.length) throw new ResolutionError("invalid_name");

    const [service] = owners;
    const resolution = await resolveName(service, name);
    // disabled while it was answering, from another page
    if (!isEnabled(service.origin)) throw new ResolutionError("disabled", service.name);

    return resolution;
  }

  return { services, isEnabled, enable, disable, disableUnusable, checkUpdate, isName, resolve };
}
