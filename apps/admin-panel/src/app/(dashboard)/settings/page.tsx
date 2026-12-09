import { db } from "@repo/database";
import { requirePagePermission } from "@/lib/page-guards";
import { Save } from "lucide-react";
import { updatePlatformSettings } from "./actions";

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  await requirePagePermission("settings:manage");

  const settings = await db.platformSetting.findMany();
  
  const getSetting = (key: string, defaultVal: string) => {
    return settings.find(s => s.key === key)?.value || defaultVal;
  };

  const commissionPct = getSetting("COMMISSION_PCT", "30");
  const defaultClassDuration = getSetting("DEFAULT_CLASS_DURATION_MIN", "60");
  const teacherMembershipFee = getSetting("TEACHER_MEMBERSHIP_FEE", "99900");

  const cardStyle = {
    background: "var(--lm-surface)",
    border: "1px solid var(--border-strong)",
  };

  return (
    <div className="p-7 space-y-6 pb-10">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[var(--text)] mb-1">Platform Settings</h1>
          <div className="flex items-center gap-2 text-[13px]">
            <span style={{ color: "var(--text)" }} className="font-semibold">Dashboard</span>
            <span style={{ color: "var(--text-subtle)" }}>/</span>
            <span style={{ color: "var(--text-muted)" }}>Settings</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="space-y-6">
          <div style={cardStyle} className="rounded-lg p-6">
            <h2 className="text-lg font-semibold text-[var(--text)] mb-4 border-b border-[var(--border-strong)] pb-2">Global Settings</h2>
            
            <form action={updatePlatformSettings} className="space-y-6">
              <div className="space-y-4">
                <div>
                  <label htmlFor="setting-commission" className="lm-label">LM Commission Percentage (%)</label>
                  <p id="setting-commission-hint" className="lm-help mb-2 mt-0">The default cut taken from all teacher bookings.</p>
                  <input 
                    required 
                    type="number" 
                    id="setting-commission" aria-describedby="setting-commission-hint" name="commissionPct" 
                    defaultValue={commissionPct} 
                    className="lm-input" 
                  />
                </div>
                
                <div>
                  <label htmlFor="setting-membership-fee" className="lm-label">Teacher Membership Fee (paise)</label>
                  <p id="setting-membership-fee-hint" className="lm-help mb-2 mt-0">The fee charged for teachers to join the platform.</p>
                  <input 
                    required 
                    type="number" 
                    id="setting-membership-fee" aria-describedby="setting-membership-fee-hint" name="teacherMembershipFee" 
                    defaultValue={teacherMembershipFee} 
                    className="lm-input" 
                  />
                </div>
                
                <div>
                  <label htmlFor="setting-class-duration" className="lm-label">Default Class Duration (minutes)</label>
                  <input 
                    required 
                    type="number" 
                    id="setting-class-duration" name="defaultClassDuration" 
                    defaultValue={defaultClassDuration} 
                    className="lm-input" 
                  />
                </div>
              </div>
              
              <button type="submit" className="lm-button-primary w-full sm:w-auto px-6 mt-1">
                <Save size={16} /> Save Settings
              </button>
            </form>
          </div>
        </div>

        <div className="space-y-6">
          <div style={cardStyle} className="rounded-lg p-6">
            <h2 className="text-lg font-semibold text-[var(--text)] mb-4 border-b border-[var(--border-strong)] pb-2">Payment Gateways</h2>
            <p className="text-sm text-[var(--text-muted)] mb-4">Integrations to be configured in Phase 2.</p>
            <div className="space-y-3">
              <div className="flex items-center justify-between p-3 bg-[var(--surface-2)] rounded border border-[var(--border-strong)]">
                <span className="text-sm text-[var(--text)]">Cashfree</span>
                <span className="text-xs bg-[var(--surface-inset)] text-[var(--text-muted)] px-2 py-1 rounded">Pending</span>
              </div>
              <div className="flex items-center justify-between p-3 bg-[var(--surface-2)] rounded border border-[var(--border-strong)]">
                <span className="text-sm text-[var(--text)]">Stripe</span>
                <span className="text-xs bg-[var(--surface-inset)] text-[var(--text-muted)] px-2 py-1 rounded">Pending</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
