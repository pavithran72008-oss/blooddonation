import React from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  Cell,
} from 'recharts';
import { BloodStockItem } from '../types';
import { INITIAL_STOCK_BASELINE } from '../lib/blood';

interface AnalyticsViewProps {
  stockItems: BloodStockItem[];
}

export function AnalyticsView({ stockItems }: AnalyticsViewProps) {
  const effectiveStock = stockItems.length > 0 ? stockItems : INITIAL_STOCK_BASELINE;

  const totalAvailable = effectiveStock.reduce((acc, s) => acc + s.unitsAvailable, 0);
  const totalReserved = effectiveStock.reduce((acc, s) => acc + s.unitsReserved, 0);
  const totalTarget = effectiveStock.reduce((acc, s) => acc + s.unitsTarget, 0);
  const totalDemand = effectiveStock.reduce((acc, s) => acc + s.dailyDemand, 0);
  const avgDaysCover = totalDemand > 0 ? (totalAvailable / totalDemand).toFixed(1) : '—';
  const criticalGroups = effectiveStock.filter((s) => s.status === 'critical').map((s) => s.bloodGroup);

  const chartData = effectiveStock.map((item) => ({
    bloodGroup: item.bloodGroup,
    Available: item.unitsAvailable,
    Reserved: item.unitsReserved,
    Target: item.unitsTarget,
    daysCover: item.dailyDemand > 0 ? Math.round((item.unitsAvailable / item.dailyDemand) * 10) / 10 : 0,
    status: item.status,
  }));

  return (
    <div className="max-w-7xl mx-auto px-6 py-10 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900">
            Blood Availability Analytics
          </h1>
          <p className="text-sm text-slate-600 mt-1.5">
            {stockItems.length > 0
              ? 'Live stock statistics aggregated from PulseLink inventory records.'
              : 'Displaying regional reference baseline until an administrator initializes live Firestore stock.'}
          </p>
        </div>
        {criticalGroups.length > 0 && (
          <p className="text-sm font-medium text-red-700">
            Critical shortage: {criticalGroups.join(', ')}
          </p>
        )}
      </div>

      {/* 4-Column KPI Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-slate-200">
        <div className="p-6">
          <p className="text-xs font-medium text-slate-500">Total Units Available</p>
          <p className="font-mono text-3xl font-semibold text-slate-900 tabular-nums mt-1">{totalAvailable}</p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">Target capacity: {totalTarget} units</p>
        </div>
        <div className="p-6">
          <p className="text-xs font-medium text-slate-500">Units Reserved</p>
          <p className="font-mono text-3xl font-semibold text-slate-900 tabular-nums mt-1">{totalReserved}</p>
          <p className="text-xs text-slate-500 mt-1">Assigned to scheduled surgeries</p>
        </div>
        <div className="p-6">
          <p className="text-xs font-medium text-slate-500">Daily Regional Demand</p>
          <p className="font-mono text-3xl font-semibold text-slate-900 tabular-nums mt-1">{totalDemand}</p>
          <p className="text-xs text-slate-500 mt-1">Units issued per day</p>
        </div>
        <div className="p-6">
          <p className="text-xs font-medium text-slate-500">Average Supply Cover</p>
          <p className="font-mono text-3xl font-semibold text-slate-900 tabular-nums mt-1">{avgDaysCover} d</p>
          <p className="text-xs text-slate-500 mt-1">Recommended buffer: 7.0+ days</p>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
          <h2 className="font-display text-base font-bold text-slate-900 mb-1">
            Available Units vs Target Capacity
          </h2>
          <p className="text-xs text-slate-500 mb-6">Grouped comparison across all eight ABO/Rh blood types</p>
          <div className="h-[320px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="bloodGroup" tick={{ fill: '#334155', fontSize: 12, fontWeight: 600 }} />
                <YAxis tick={{ fill: '#64748b', fontSize: 12 }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    borderColor: '#cbd5e1',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="Available" fill="#b91c1c" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Reserved" fill="#475569" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Target" fill="#cbd5e1" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
          <h2 className="font-display text-base font-bold text-slate-900 mb-1">
            Estimated Days of Supply
          </h2>
          <p className="text-xs text-slate-500 mb-6">Calculated as available units divided by daily demand</p>
          <div className="h-[320px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} layout="vertical" margin={{ top: 4, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                <XAxis type="number" tick={{ fill: '#64748b', fontSize: 12 }} unit="d" />
                <YAxis dataKey="bloodGroup" type="category" width={40} tick={{ fill: '#0f172a', fontSize: 12, fontWeight: 600 }} />
                <Tooltip
                  formatter={(value: unknown) => [`${String(value)} days`, 'Supply Cover']}
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    borderColor: '#cbd5e1',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="daysCover" radius={[0, 4, 4, 0]}>
                  {chartData.map((entry) => (
                    <Cell
                      key={entry.bloodGroup}
                      fill={
                        entry.status === 'critical'
                          ? '#b91c1c'
                          : entry.status === 'low'
                          ? '#d97706'
                          : '#15803d'
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Inventory Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="font-display text-base font-bold text-slate-900">
            Inventory Breakdown by Blood Group
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-6 py-3">Blood Group</th>
                <th className="px-6 py-3 text-right">Available</th>
                <th className="px-6 py-3 text-right">Reserved</th>
                <th className="px-6 py-3 text-right">Target</th>
                <th className="px-6 py-3 text-right">Daily Demand</th>
                <th className="px-6 py-3 text-right">Days Cover</th>
                <th className="px-6 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {effectiveStock.map((item) => {
                const daysCover = item.dailyDemand > 0 ? (item.unitsAvailable / item.dailyDemand).toFixed(1) : '—';
                const statusColor =
                  item.status === 'critical'
                    ? 'text-red-700 font-semibold'
                    : item.status === 'low'
                    ? 'text-amber-700 font-medium'
                    : 'text-emerald-700 font-medium';
                return (
                  <tr key={item.bloodGroup} className="hover:bg-slate-50">
                    <td className="px-6 py-3.5 font-mono font-bold text-slate-900">{item.bloodGroup}</td>
                    <td className="px-6 py-3.5 text-right font-mono tabular-nums text-slate-900">{item.unitsAvailable}</td>
                    <td className="px-6 py-3.5 text-right font-mono tabular-nums text-slate-600">{item.unitsReserved}</td>
                    <td className="px-6 py-3.5 text-right font-mono tabular-nums text-slate-600">{item.unitsTarget}</td>
                    <td className="px-6 py-3.5 text-right font-mono tabular-nums text-slate-600">{item.dailyDemand}/day</td>
                    <td className="px-6 py-3.5 text-right font-mono tabular-nums text-slate-900">{daysCover} d</td>
                    <td className={`px-6 py-3.5 text-xs capitalize ${statusColor}`}>{item.status}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
