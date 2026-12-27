local json = require("aotenjo_agent.json")
local M = {}
local function safe(fn, fallback) local ok, v = pcall(fn); if ok and v ~= nil then return v end; return fallback end
local function localize(k) return CS.GameLocalizationManager.GetLocalizedText(k) end
local boss_cache={}
local function registered_boss(name)
    if boss_cache[name] then return boss_cache[name] end
    local found
    pcall(function()
        for _,list in ipairs({CS.Bosses.BossList,CS.Bosses.FinalBossList}) do
            if list then for i=0,list.Length-1 do
                local candidate=list[i]
                if candidate and tostring(candidate.name)==name then found=candidate;break end
            end end
            if found then break end
        end
    end)
    found=found or safe(function() return CS.Bosses[name] end)
    if found then boss_cache[name]=found end
    return found
end
function M.properties(p, player, compact)
    if not p then return nil end
    local result = {}
    for _, name in ipairs({"material", "font", "mask"}) do
        local item = safe(function() return p[name] end)
        if item then
            result[name] = { key = safe(function() return tostring(item:GetRegName()) end, "unknown"),
                debuff = safe(function() return item:IsDebuff() == true end, false),
                description = not compact and safe(function() return tostring(item:GetDescription(localize, player)) end, "") or nil }
        end
    end
    return result
end
function M.tile(t, player, compact)
    return { properties = M.properties(safe(function() return t.properties end), player, compact),
        red = safe(function() return t:ContainsRed(player) == true end),
        debuffed = safe(function() return t.properties:IsDebuffed() == true end, false) }
end
function M.destination(d)
    local t = d:GetType(); local variant = tostring(t.Name)
    while t and not tostring(t.Name):match("Destination$") do t = t.BaseType end
    return { destination_type = t and tostring(t.Name) or variant, variant_type = t and variant ~= tostring(t.Name) and variant or nil,
        event_name = safe(function() return tostring(d:GetEventName()) end, tostring(d.eventName or "")),
        on_sale = d.onSale == true,
        description = safe(function() return tostring(d:GetDescription(localize)) end, ""),
        sale_description = safe(function() return tostring(d:GetSaleDescription(localize)) end, "") }
end
function M.boss(player)
    local boss = player.currentBoss
    if not boss then return nil end
    local names = json.array()
    local name = tostring(boss.name or "")
    if name == "Lossless" then
        local offset = math.max(0, math.floor(((player.Level or 1) - 1) / 16)) * 4
        local fought = player.upcomingBosses
        for i = 0, 2 do if fought and offset+i < fought.Count then names[#names+1] = tostring(fought[offset+i]) end end
    else names[1] = name end
    local kind = safe(function() return tostring(boss:GetType().Name) end, "")
    return { name = name, inherited = names, harder = kind:match("Harder") ~= nil,
        description = safe(function() return tostring(boss:GetDescription(player, localize)) end, "") }
end
function M.boss_preview(player)
    local level = player.Level or 1
    local index = math.floor((level - 1) / 4)
    local known = player.upcomingBosses
    if not known or index < 0 or index >= known.Count then return nil end
    local name = tostring(known[index])
    -- Read the existing registered ordinary preview. GetNextBoss and redraw
    -- APIs can consume randomness or generate a missing boss, so never call them.
    local boss = registered_boss(name)
    if not boss then return nil end
    local inherited = json.array()
    if name == "Lossless" then
        local offset = math.floor((level - 1) / 16) * 4
        for i = 0, 2 do
            if offset+i >= known.Count then return nil end
            inherited[#inherited+1] = tostring(known[offset+i])
        end
    else inherited[1] = name end
    local harder = safe(function() return player:HarderBossesEnabled() end, false)
    return { name=name, inherited=inherited, harder=harder, level=index*4+4,
        source="generated_current_chapter", visible=true,
        description=not harder and safe(function() return tostring(boss:GetDescription(player, localize)) end, "") or "" }
end
function M.preview_bindings()
    local result={}
    for _,name in ipairs({"Uncomplete","Undefeatable","Lossless"}) do
        local boss=registered_boss(name)
        result[name]=boss~=nil and tostring(boss.name)==name
    end
    return result
end
return M
