# BlastRadius Privacy Policy

**Effective date:** December 2026  
**Contact:** will060710@gmail.com  
**Repository:** https://github.com/weifish0/blastradius

## 1. Data Residency & Zero External Egress

BlastRadius is built natively on **Atlassian Forge** and is eligible for the **Runs on Atlassian** program.

- **No external servers or third-party data transfer:** BlastRadius declares zero external egress URLs and transmits no customer Jira, Confluence, JSM, or Teamwork Graph data outside Atlassian's cloud infrastructure.
- **No external API keys or secrets:** All computation runs deterministically within Atlassian Forge functions.

## 2. Data Accessed and Stored

- **Permission-scoped reads (`asUser`):** All reads against Jira, Confluence, Jira Service Management, and Teamwork Graph execute under the calling user's permissions. BlastRadius only accesses items the user is already authorized to view.
- **Forge SQL storage:** BlastRadius stores assessment snapshots, parsed ADR rules, change freeze windows, risk waivers (with tamper-evident SHA-256 hash chains), and MCP/Rovo tool audit logs inside the site's isolated Forge SQL database.
- **Teamwork Graph connector:** When explicitly enabled by a site administrator, BlastRadius publishes assessment summaries back to the site's own Teamwork Graph as `atlassian:document` objects.
- **Logging:** Structured runtime logs record identifiers and timing metadata only; issue descriptions and page bodies are not logged.

## 3. Demo Data & Retention

- Data created via **Judge Demo Mode** is tagged with `blastradius-demo` and can be removed at any time via **Command Center → Judge demo → Clean up demo data**.
- Uninstalling BlastRadius deletes all stored Forge SQL data in accordance with Atlassian Forge's standard data retention policy.

## 4. Contact

For privacy questions or data deletion inquiries, open an issue at https://github.com/weifish0/blastradius/issues or email will060710@gmail.com.
