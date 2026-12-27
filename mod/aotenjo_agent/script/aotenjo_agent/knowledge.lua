local json = require("aotenjo_agent.json")
local M = {}
local observations = require("aotenjo_agent.observations")
function M.yaku_name(value)
    local ok, name = pcall(function() return value:ToString() end)
    if not ok or not name then name = tostring(value) end
    return (tostring(name):gsub(":%s*%-?%d+%s*$", ""))
end
local function key(tile) return tostring(tile:GetCategory()) .. "/" .. tostring(tile:GetOrder()) end
local function names(collection, array)
    local result = json.array()
    if not collection then return result end
    local n = array and collection.Length or collection.Count
    for i = 0, n - 1 do result[#result + 1] = M.yaku_name(collection[i]) end
    table.sort(result)
    return result
end
-- The public SkillSet overload resolves InfoMap itself. Do not lose a level
-- because an optional metadata field or a dictionary indexer is unavailable.
function M.levels(player, learned)
    local rows, missing, hints = json.array(), json.array(), json.array()
    local ok, skill = pcall(function() return player:GetSkillSet() end)
    for i = 0, (learned and learned.Length or 0) - 1 do
        local y = learned[i]
        local name = M.yaku_name(y)
        local got, value = pcall(function() return skill:GetLevel(y) end)
        if not got or type(value) ~= "number" then
            got, value = pcall(function()
                local map = CS.Aotenjo.YakuTester.InfoMap
                local indexed,info=pcall(function() return map[y] end)
                if not indexed or not info then info=map:get_Item(y) end
                return info:GetLevel(player)
            end)
        end
        local computed, fan = pcall(function()
            local mult=player:GetYakuMultiplier(y)
            local values=json.array()
            for n=1, math.min(8,player:GetMaxPlayingStage()) do
                values[n]=skill:CalculateFan(y,n,0)*mult
                assert(values[n]>=0 and values[n]<math.huge)
            end
            return values
        end)
        if got and type(value) == "number" and value >= 0 then
            local row = {name=name, level=value}
            if computed then row.fan_by_blocks=fan end
            rows[#rows+1] = row
        else
            missing[#missing+1] = name
            if computed then hints[#hints+1]={name=name,fan_by_blocks=fan} end
        end
    end
    table.sort(rows,function(a,b) return a.name<b.name end)
    table.sort(hints,function(a,b) return a.name<b.name end)
    table.sort(missing)
    return rows, {expected=learned and learned.Length or 0, read=#rows, missing=missing,
        complete=learned ~= nil and #missing == 0, skill_available=ok and skill ~= nil},hints
end
local function variant(k, fu, keys, debuffed, red)
    return table.concat({k,tostring(fu),keys.material or "",keys.font or "",keys.mask or "",
        tostring(debuffed==true),tostring(red==true)}, "/")
end
function M.read(player, hand)
    -- Aggregate the same full-deck composition available in the game's deck view.
    -- No tile order or individual unseen tile properties are returned.
    local all = player:GetAllTiles()
    local counts, by_key = json.array(), {}
    local templates, template_map, debuffs = json.array(), {}, 0
    for i = 0, all.Count - 1 do
        local tile = all[i]
        local k = key(tile)
        local properties = tile.properties
        local ok, debuffed = pcall(function() return properties:IsDebuffed() end)
        if ok and debuffed then debuffs = debuffs + 1 end
        local fu = tile:GetBaseFu()
        local property_keys = {}
        for _, name in ipairs({"material", "font", "mask"}) do
            local got, value = pcall(function() return tostring(properties[name]:GetRegName()) end)
            if got then property_keys[name] = value end
        end
        local red_ok, red = pcall(function() return tile:ContainsRed(player) end)
        local tk = variant(k,fu,property_keys,ok and debuffed,red_ok and red)
        local template = template_map[tk]
        if not template then
            template = {category=tostring(tile:GetCategory()),order=tile:GetOrder(),base_fu=fu,total=0,unseen=0,
                property_keys=property_keys,debuffed=ok and debuffed == true,red=red_ok and red==true}
            template_map[tk]=template; templates[#templates+1]=template
        end
        template.total=template.total+1; template.unseen=template.unseen+1
        local entry = by_key[k]
        if not entry then
            entry = { key = k, category = tostring(tile:GetCategory()), order = tile:GetOrder(),
                total = 0, unseen = 0 }
            by_key[k] = entry; counts[#counts + 1] = entry
        end
        entry.total = entry.total + 1; entry.unseen = entry.unseen + 1
    end
    local function remove(k, tile)
        local entry = by_key[k]
        if entry then entry.unseen = math.max(0, entry.unseen - 1) end
        local keys = {}
        for _, name in ipairs({"material","font","mask"}) do
            if tile.properties and tile.properties[name] then keys[name]=tile.properties[name].key end
        end
        local t=template_map[variant(k,tile.base_fu,keys,tile.debuffed,tile.red)]
        if t then t.unseen=math.max(0,t.unseen-1) end
    end
    local function visible(t)
        local tile=observations.tile(t,player,true)
        tile.category=tostring(t:GetCategory()); tile.order=t:GetOrder()
        tile.base_fu=t:GetBaseFu(); tile.name=t:ToString()
        remove(key(t),tile)
        return tile
    end
    for _, tile in ipairs(hand) do remove(tostring(tile.category) .. "/" .. tostring(tile.order),tile) end
    local river = player:GetRiverTiles()
    if river then for i = 0, river.Count - 1 do visible(river[i]) end end
    local accumulated = player:GetAccumulatedPermutation()
    local settled, active = json.array(), json.array()
    if accumulated then
        local tiles = accumulated:ToTiles()
        if tiles then
            for i = 0, tiles.Count - 1 do
                settled[#settled + 1] = visible(tiles[i])
            end
        end
        local ok, yakus = pcall(function() return accumulated:GetYakus(player, false) end)
        if ok then active = names(yakus, false) end
    end
    table.sort(counts, function(a, b) return a.key < b.key end)
    table.sort(templates, function(a,b) return json.encode(a) < json.encode(b) end)
    local learned = player:GetLearntYakus()
    local levels, status, hints = M.levels(player,learned)
    local non_native_ok, non_native_count = pcall(function() return player:GetNonNativeYaku().Length end)
    return { deck_counts = counts, settled = settled, active_yakus = active,
        learned_yakus = names(learned, true), yaku_levels = levels, level_status=status, fan_hints=hints,
        tile_templates = templates, deck_debuffs = debuffs,
        non_native_yaku_count = non_native_ok and non_native_count or nil,
        native_yakus = player.nativeYakus and names(player.nativeYakus,true) or nil }
end
return M

