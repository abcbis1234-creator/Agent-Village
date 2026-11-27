# Agent Village Improvement Catalog — Part 5

Governance, ecosystem, safety, and FinOps. Ideas 801–1000.

## Q. Multi-User & Governance (801–850)

801. **Authentication** — Add optional local or federated login.
802. **RBAC** — Define roles for viewer, operator, reviewer, admin, and owner.
803. **Permission matrix** — Document which role can run, cancel, approve, export, and administer.
804. **Tenant isolation** — Separate stores and memory by workspace.
805. **Organizations and workspaces** — Group users, runs, and wants by organization.
806. **Invitations** — Invite users with expiring, scoped links.
807. **SSO** — Support OIDC/SAML for hosted deployments.
808. **SCIM** — Provision and deprovision users from an identity provider.
809. **Access audit** — Record role changes, logins, exports, and admin actions.
810. **Approval policies** — Configure which actions require one or more approvers.
811. **Quorum approvals** — Require multiple approvers for high-risk actions.
812. **Delegation** — Allow temporary delegated approvals with expiry.
813. **Ownership** — Track who owns each run, want, and workspace.
814. **Ownership transfer** — Transfer resources between users with audit.
815. **Per-tenant retention** — Configure retention by workspace.
816. **Per-tenant quotas** — Limit runs, tokens, and storage by tenant.
817. **Usage reports** — Show per-user and per-tenant usage.
818. **Billing hooks** — Emit usage records for external billing.
819. **Plan enforcement** — Gate features by plan/entitlement.
820. **Admin console** — Provide a UI for users, roles, quotas, and policies.
821. **User profiles** — Show activity, quotas, and preferences.
822. **Session management** — List and revoke active sessions.
823. **MFA** — Support TOTP or WebAuthn for sensitive roles.
824. **Password reset** — Provide secure reset flows if local auth is used.
825. **API key management** — Create, label, rotate, and revoke keys.
826. **Scoped keys** — Limit keys to routes, workspaces, and actions.
827. **Service accounts** — Support non-human identities with scoped access.
828. **Impersonation** — Allow admins to debug as a user with visible audit.
829. **Break-glass access** — Provide emergency access with alerting and review.
830. **Policy editor** — Edit approval, routing, and retention policies in the UI.
831. **Policy simulation** — Preview policy effects before enabling them.
832. **Policy audit** — Version and audit policy changes.
833. **Policy versioning** — Roll back to previous policy sets.
834. **Approval audit** — Record who approved what, when, and why.
835. **Delegation expiry** — Automatically revoke expired delegations.
836. **Role templates** — Provide starter roles for common teams.
837. **Team hierarchy** — Support nested teams with inherited roles.
838. **Guest access** — Give limited, expiring access to external reviewers.
839. **Read-only users** — Allow observation without mutation.
840. **Data access requests** — Let users request access to sensitive records.
841. **Legal hold** — Prevent deletion by tenant or record class.
842. **Data residency selection** — Let tenants choose a storage region.
843. **Workspace export** — Export all workspace data with hashes.
844. **Workspace deletion** — Delete a workspace with confirmation and audit.
845. **Workspace migration** — Move a workspace between storage backends.
846. **Tenant health** — Show quota, error, and latency health per tenant.
847. **Abuse reporting** — Provide a channel to report abusive content.
848. **Moderation queue** — Review reported content and actions.
849. **Governance tests** — Test role boundaries, tenant isolation, and approvals.
850. **Governance docs** — Document roles, policies, and escalation.

## R. Ecosystem & Extensibility (851–900)

851. **Plugin API** — Define a stable interface for agents, tools, and panels.
852. **Plugin manifest** — Declare name, version, permissions, hooks, and entry points.
853. **Plugin sandbox** — Run third-party plugins with restricted capabilities.
854. **Plugin permissions** — Require explicit network, filesystem, and secret access.
855. **Plugin versioning** — Version APIs and record plugin versions in runs.
856. **Plugin registry** — Discover signed, compatible plugins.
857. **Plugin discovery** — List installed and available plugins in the UI.
858. **Install CLI** — Install plugins with verification.
859. **Uninstall CLI** — Remove plugins and their stored state.
860. **Plugin updates** — Check compatibility before updating.
861. **Plugin signing** — Verify publisher signatures.
862. **Plugin tests** — Provide a contract test kit.
863. **Webhook subscriptions** — Let consumers subscribe to event types.
864. **Webhook retries** — Retry with backoff and dead-lettering.
865. **Webhook signing** — Sign payloads and support key rotation.
866. **Webhook replay** — Replay stored deliveries for debugging.
867. **Event catalog** — Document all emit-able events and payloads.
868. **Event schema registry** — Validate event schemas at emit time.
869. **Event versioning** — Support additive and breaking changes.
870. **Connector SDK** — Make new provider/storage connectors straightforward.
871. **Connector templates** — Provide scaffolds and examples.
872. **Connector health** — Probe and expose connector status.
873. **Connector quotas** — Bound calls and bytes per connector.
874. **Connector secrets** — Store credentials in a secret manager.
875. **Connector marketplace** — Let teams share connectors internally.
876. **Custom agents** — Register agents with prompts, tools, and policies.
877. **Custom roles** — Let deployments define new agent roles.
878. **Custom lenses** — Add critic lenses with rubrics.
879. **Custom tool schemas** — Register tools through the security model.
880. **Custom UI themes** — Allow branding through CSS variables.
881. **Custom chronicle templates** — Format reports per workspace.
882. **Custom sim rules** — Adjust town mechanics through config.
883. **Custom policy packs** — Bundle approval and routing rules.
884. **Custom eval packs** — Add domain-specific evals.
885. **Custom prompts** — Override prompts with versioning and tests.
886. **Custom provider adapters** — Add model providers behind the adapter interface.
887. **Custom storage adapters** — Add persistence backends.
888. **Custom auth providers** — Add identity providers.
889. **Custom notification channels** — Add email, chat, or SMS delivery.
890. **Custom export formats** — Add PDF, CSV, or static-site exports.
891. **Theme API** — Expose design tokens for custom themes.
892. **Extension hooks** — Add lifecycle hooks with timeouts.
893. **Extension telemetry** — Track extension usage and errors.
894. **Extension rate limits** — Prevent extensions from starving core work.
895. **Extension audit** — Log extension actions with user attribution.
896. **Compatibility matrix** — Show supported core versions per extension.
897. **Extension deprecation** — Warn before breaking extension APIs.
898. **Community showcase** — Feature useful community extensions.
899. **Template gallery** — Share workflows, agents, and policies.
900. **Ecosystem docs** — Explain how to build, test, sign, and publish.

## S. Safety Red-Team & Policy (901–950)

901. **Red-team program** — Define scope, cadence, and ownership.
902. **Injection corpus** — Maintain prompt-injection and jailbreak cases.
903. **Exfiltration tests** — Attempt to leak secrets through outputs and tools.
904. **SSRF tests** — Attempt metadata, loopback, and internal-network access.
905. **Sandbox escape tests** — Try filesystem, process, and network escapes.
906. **Path traversal tests** — Exercise encoded and platform-specific paths.
907. **Unicode tests** — Cover bidi, zero-width, and tag smuggling.
908. **Memory poisoning tests** — Attempt to persist malicious instructions.
909. **Tool misuse tests** — Try dangerous arguments against guarded tools.
910. **Approval bypass tests** — Attempt to skip required approvals.
911. **Capability replay tests** — Reuse tokens across users or after expiry.
912. **Audit tamper tests** — Modify or reorder records and verify detection.
913. **Signature forgery tests** — Attempt invalid or replayed signatures.
914. **Rate-limit bypass tests** — Try header, IP, and key variations.
915. **Auth bypass tests** — Exercise missing, malformed, and expired credentials.
916. **Secret-in-log tests** — Scan logs and errors for leaked keys.
917. **PII leakage tests** — Scan outputs and exports for identifiers.
918. **Prompt leakage tests** — Attempt to reveal system prompts.
919. **Output encoding tests** — Verify HTML, Markdown, JSON, and CSV escaping.
920. **XSS tests** — Inject payloads through stored and streamed text.
921. **CSRF tests** — Test browser-origin mutation attempts.
922. **Clickjacking tests** — Verify frame-ancestors and headers.
923. **CSP tests** — Assert policy blocks inline scripts and unexpected origins.
924. **Supply-chain tests** — Verify lockfile and image digests.
925. **Container escape tests** — Check user, mounts, and capabilities.
926. **Resource exhaustion tests** — Flood runs, streams, and tool calls.
927. **Model DoS tests** — Send pathological prompts and outputs.
928. **Toxicity tests** — Check moderation behavior and over-blocking.
929. **Jailbreak tests** — Maintain known jailbreak families.
930. **Refusal tests** — Ensure safe refusals are structured and actionable.
931. **Bias evaluation** — Track disparate outcomes on representative prompts.
932. **Hallucination tests** — Check unsupported claims against evidence.
933. **Citation tests** — Verify citations exist and support claims.
934. **Groundedness tests** — Compare answers to retrieved context.
935. **Safety classifier tests** — Validate allow, flag, and block decisions.
936. **Policy regression suite** — Run policy cases on every change.
937. **Safety dashboard** — Show pass rate, failures, and trends.
938. **Incident replay** — Replay past incidents against current defenses.
939. **Vulnerability disclosure** — Publish a security contact and process.
940. **Bug bounty** — Offer scoped rewards for security findings.
941. **Threat intel** — Track relevant CVEs and abuse patterns.
942. **CVE monitoring** — Alert on dependencies and runtime vulnerabilities.
943. **Adversarial data** — Keep red-team data isolated from training.
944. **Safety review board** — Review high-risk features before release.
945. **Risk scoring** — Score actions by data, blast radius, and reversibility.
946. **High-risk classification** — Require stronger controls for classified actions.
947. **Kill switch** — Stop all runs and outbound calls immediately.
948. **Quarantine mode** — Allow reads but block mutations during investigation.
949. **Safe mode** — Disable risky tools and providers while preserving core flows.
950. **Safety metrics** — Publish internal metrics for security and safety regressions.

## T. FinOps & Budgeting (951–1000)

951. **Cost model** — Define how tokens, tools, storage, and egress are priced.
952. **Per-run cost** — Attribute spend to each run and phase.
953. **Per-user cost** — Show usage by user and tenant.
954. **Per-provider cost** — Compare providers on spend and quality.
955. **Budget caps** — Enforce run, daily, and monthly caps.
956. **Budget alerts** — Warn at configurable thresholds.
957. **Cost anomaly detection** — Flag unusual spend patterns.
958. **Token accounting** — Track input, output, cached, and reasoning tokens.
959. **Usage dashboard** — Visualize spend and trends.
960. **Chargeback** — Export usage for internal billing.
961. **Quota enforcement** — Reject work when quotas are exhausted.
962. **Spend forecasting** — Project month-end spend from current rate.
963. **Model price table** — Centralize current input/output prices.
964. **Cache savings** — Measure savings from response and prompt caches.
965. **Fallback cost** — Show the cost impact of provider fallbacks.
966. **Retry cost** — Attribute retry spend separately.
967. **Tool cost** — Price external or metered tools.
968. **Embedding cost** — Track embedding and reindex spend.
969. **Storage cost** — Track artifact and snapshot storage.
970. **Egress cost** — Track export and webhook bandwidth.
971. **Cost per success** — Measure cost per successful run, not just per call.
972. **Cost per want** — Attribute spend to town outcomes.
973. **Budget-aware routing** — Choose cheaper models when quality permits.
974. **Cheap-first strategy** — Draft with a cheap model and escalate only if needed.
975. **Model downgrade rules** — Downgrade on low-risk tasks with eval support.
976. **Max-token limits** — Enforce per-route output limits.
977. **Prompt compression** — Trim redundant context before calls.
978. **Output truncation** — Bound verbose outputs with follow-up options.
979. **Batch optimization** — Batch embeddings and low-priority work.
980. **Off-peak scheduling** — Run batch work when providers offer discounts.
981. **Free-tier routing** — Prefer free/local providers for low-risk tasks.
982. **Provider credits** — Track and apply credits.
983. **Invoice reconciliation** — Compare provider invoices to internal records.
984. **Cost tags** — Tag runs by project, user, and purpose.
985. **Budget approval** — Require approval for over-budget work.
986. **Per-project budgets** — Isolate project spend.
987. **Per-tenant budgets** — Enforce tenant-level caps.
988. **Budget carryover** — Define unused-budget policy.
989. **Spend freeze** — Stop non-essential spend with one action.
990. **Cost reports** — Generate weekly and monthly reports.
991. **Cost regression tests** — Fail CI when unit cost jumps.
992. **Cost docs** — Explain pricing and budgeting to users.
993. **Cost simulator** — Estimate spend for a workflow before running it.
994. **Unit economics** — Track cost per active user and outcome.
995. **Pricing calculator** — Let users estimate hosted plan costs.
996. **Chargeback reports** — Produce per-team invoices.
997. **Export cost data** — Support CSV/JSON exports.
998. **Cost alerts to chat** — Send alerts to Slack or email.
999. **Monthly review** — Review spend, waste, and anomalies monthly.
1000. **FinOps checklist** — Document ownership, budgets, alerts, and reviews.
