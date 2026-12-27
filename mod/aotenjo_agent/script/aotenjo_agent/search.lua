local json = require("aotenjo_agent.json")
local knowledge = require("aotenjo_agent.knowledge")
local M = {}
local jobs, order, active = {}, {}, nil
local MAX_TILES, TOP, PER_STRUCTURE = 20, 64, 2
local function clock() return CS.UnityEngine.Time.realtimeSinceStartup end
local function advance(i, n, k)
    for p = k, 1, -1 do
        if i[p] < n - k + p then
            i[p] = i[p] + 1
            for j = p + 1, k do i[j] = i[j - 1] + 1 end
            return true
        end
    end
    return false
end
local function choose(n, k)
    if n < k then return 0 end
    local x = 1
    for i = 1, k do x = x * (n - k + i) / i end
    return x
end
local function remember(id, job)
    jobs[id] = job; order[#order + 1] = id
    while #order > 4 do
        local old = table.remove(order, 1)
        if old ~= active then jobs[old] = nil end
    end
end
local goal_names = {"epic", "legendary", "impossible", "transformed_honors", "altered_hand", "aka"}
local function public(job)
    local candidates, seen = json.array(), {}
    for _, c in ipairs(job.top) do candidates[#candidates + 1] = c; seen[c.key] = true end
    for _, goal in ipairs(goal_names) do
        local c = job.bonus[goal]
        if c and not seen[c.key] then candidates[#candidates + 1] = c; seen[c.key] = true end
    end
    local extras = {}
    for _, c in pairs(job.yakuTop or {}) do extras[#extras+1] = c end
    table.sort(extras, function(a,b) return a.score > b.score or (a.score == b.score and a.key < b.key) end)
    local added = 0
    for _, c in ipairs(extras) do
        if not seen[c.key] and added < 32 then
            candidates[#candidates+1] = c; seen[c.key] = true; added = added + 1
        end
    end
    if job.status == "done" and not job.enriched then
        job.enriched = true
        for _, c in ipairs(candidates) do
            local perm = job.perms[c]
            if perm then
                local ok, yakus = pcall(function() return perm:GetYakus(job.player, false) end)
                if ok and yakus then
                    local contributions = json.array()
                    for i = 0, yakus.Count - 1 do
                        local y = yakus[i]
                        local got, fan = pcall(function() return job.player:GetFanForYaku(y, perm) end)
                        if got and type(fan) == "number" and fan == fan and fan < math.huge then
                            contributions[#contributions+1] = { name=knowledge.yaku_name(y), fan=fan }
                        end
                    end
                    c.yaku_fan = contributions
                end
            end
        end
    end
    return { id = job.id, status = job.status, session = job.session, revision = job.revision,
        checked = job.checked, total = job.total, valid = job.valid, candidates = candidates, error = job.error }
end
local function insert(job, candidate, perm, signature)
    local top, matches, worst = job.top, 0, nil
    if #top >= TOP and candidate.score < top[#top].score then return end
    for i, existing in ipairs(top) do
        if job.signatures[existing.key] == signature then matches = matches + 1; worst = i end
    end
    if matches >= PER_STRUCTURE then
        local existing = top[worst]
        if candidate.score < existing.score or
            (candidate.score == existing.score and candidate.key >= existing.key) then return end
        job.signatures[existing.key] = nil
        table.remove(top, worst)
    end
    local at = #top + 1
    for i = 1, #top do
        if candidate.score > top[i].score or (candidate.score == top[i].score and candidate.key < top[i].key) then
            at = i; break
        end
    end
    if at <= TOP then
        local ok, yakus = pcall(function() return perm:GetYakus(job.player, false) end)
        candidate.yakus = json.array()
        if ok and yakus then
            for i = 0, yakus.Count - 1 do candidate.yakus[#candidate.yakus + 1] = knowledge.yaku_name(yakus[i]) end
            table.sort(candidate.yakus)
        end
        table.insert(top, at, candidate)
        job.signatures[candidate.key] = signature
        if #top > TOP then
            local removed = table.remove(top)
            job.signatures[removed.key] = nil
        end
    end
end
-- Retain the best visible candidate for each achievement condition even when it falls outside the score shortlist.
local function achievement_goals(job, candidate, perm, transformed_honors, transformed_count)
    if not job.focus or job.focus == "" then return end
    local goals = {}
    if job.focus == "transformed_honors" and transformed_honors >= 4 then goals.transformed_honors = true end
    if job.focus == "altered_hand" and transformed_count >= 8 then goals.altered_hand = true end
    local needs_full = job.focus == "epic" or job.focus == "legendary" or job.focus == "impossible" or job.focus == "aka"
    local ok, full = false, false
    if needs_full then ok, full = pcall(function() return perm:IsFullHand(job.player) end) end
    candidate.full_hand = ok and full == true or false
    if candidate.full_hand then
        local got, yakus = pcall(function() return perm:GetYakus(job.player, false) end)
        if got and yakus then
            candidate.yakus = json.array()
            for i = 0, yakus.Count - 1 do
                local yaku = yakus[i]
                candidate.yakus[#candidate.yakus + 1] = knowledge.yaku_name(yaku)
                if job.focus == "epic" or job.focus == "legendary" then
                    local known, rarity = pcall(function()
                        local info = CS.Aotenjo.YakuTester.InfoMap:get_Item(yaku)
                        return tostring(info.rarity):upper():match("^([A-Z]+)")
                    end)
                    if known and rarity == "EPIC" then goals.epic = true end
                    if known and rarity == "LEGENDARY" then goals.legendary = true end
                elseif job.focus == "impossible" then
                    local level_ok, level = pcall(function() return job.player:GetSkillSet():GetLevel(yaku) end)
                    if level_ok and level <= 0 then goals.impossible = true end
                end
            end
            table.sort(candidate.yakus)
        end
        local red_ok, all_red = false, false
        if job.focus == "aka" then red_ok, all_red = pcall(function()
            local tiles = perm:ToTiles()
            if not tiles or tiles.Count == 0 then return false end
            for i = 0, tiles.Count - 1 do
                if not job.player:DetermineFontCompatibility(tiles[i], CS.Aotenjo.TileFont.RED) then return false end
            end
            return true
        end) end
        if red_ok and all_red then goals.aka = true end
    end
    candidate.goals = json.array()
    for _, goal in ipairs(goal_names) do
        if goals[goal] then
            candidate.goals[#candidate.goals + 1] = goal
            if not job.bonus[goal] or candidate.score > job.bonus[goal].score then job.bonus[goal] = candidate end
        end
    end
end
local function evaluate(job)
    local tiles = CS.System.Collections.Generic.List(CS.Aotenjo.Tile)()
    local ids, parts, transformed_honors, transformed_count = json.array(), {}, 0, job.previous_transformed
    for k = 1, job.size do
        local entry = job.tiles[job.indices[k]]
        tiles:Add(entry.tile); ids[k] = entry.id; parts[k] = entry.signature
        if entry.transformed_honor then transformed_honors = transformed_honors + 1 end
        if entry.transformed then transformed_count = transformed_count + 1 end
    end
    local hand = CS.Aotenjo.Hand(tiles)
    local perms
    if job.blocks then
        perms = hand:GetPerms(job.blocks, job.player, 0, nil)
    else
        perms = hand:GetPerms(job.player, 0, nil)
    end
    if not perms or perms.Count == 0 then return end
    local best, best_perm = nil, nil
    if perms then
        for p = 0, perms.Count - 1 do
            local perm = perms[p]
            local score = perm:GetScore(job.player)
            local value = score:GetScore()
            if value == value and value > 0 and value < math.huge and (not best or value > best.score) then
                best = { tiles = ids, score = value, fu = score:GetFu(), fan = score:GetFan(),
                    type = tostring(perm:GetPermType()), key = table.concat(ids, ",") }
                best_perm = perm
            end
        end
    end
    if best then
        job.perms[best] = best_perm
        job.valid = job.valid + 1
        local ok, yakus = pcall(function() return best_perm:GetYakus(job.player, false) end)
        if ok and yakus then
            best.yakus = json.array()
            for i = 0, yakus.Count - 1 do
                local name = knowledge.yaku_name(yakus[i])
                best.yakus[#best.yakus+1] = name
                local prior = job.yakuTop[name]
                if not prior or best.score > prior.score then job.yakuTop[name] = best end
            end
            table.sort(best.yakus)
        end
        table.sort(parts)
        achievement_goals(job, best, best_perm, transformed_honors, transformed_count)
        insert(job, best, best_perm, table.concat(parts, "|"))
    end
end
function M.start(id, state, ctx, focus)
    focus = focus or ""
    if not state.can_act or state.play_mode ~= 0 or not state.play_selection_mode then
        return nil, "NOT_INTERACTABLE", "Normal hand play is not ready."
    end
    local n = #state.tiles
    if n < 5 or n > MAX_TILES then return nil, "UNSUPPORTED_HAND_SIZE", "Search supports 5 to 20 tiles." end
    if active and jobs[active] and jobs[active].status == "running" then
        local previous = jobs[active]
        if previous.session == state.session and previous.revision == state.revision and previous.focus == focus then return public(previous) end
        previous.status = "stale"
    end
    local function type_name(value)
        if not value then return "" end
        local ok, name = pcall(function() return value:GetType().FullName end)
        return ok and tostring(name) or ""
    end
    local tiles = {}
    for i, t in ipairs(state.tiles) do
        local tile = ctx.entries[t.id].tile
        local signature = t.id
        if t.category and t.order then
            local properties = tile.properties
            local extra = properties and table.concat({type_name(properties.material), type_name(properties.font),
                type_name(properties.mask)}, "/") or ""
            signature = table.concat({t.category, tostring(t.order), tostring(t.base_fu or 0), extra}, "/")
        end
        local transform_ok, transformed, honor_ok, honor = false, false, false, false
        if focus == "transformed_honors" or focus == "altered_hand" then
            transform_ok, transformed = pcall(function() return tile:GetLastTransform() ~= nil end)
            if focus == "transformed_honors" then honor_ok, honor = pcall(function() return tile:IsHonor(ctx.player) end) end
        end
        tiles[i] = { id = t.id, tile = tile, signature = signature,
            transformed = transform_ok and transformed == true,
            transformed_honor = transform_ok and transformed == true and honor_ok and honor == true }
    end
    local blocks, previous_transformed = nil, 0
    local ok, accumulated = pcall(function() return ctx.player:GetAccumulatedPermutation() end)
    if ok and accumulated and accumulated.blocks and accumulated.blocks.Length > 0 then
        blocks = CS.System.Collections.Generic.List(CS.Aotenjo.Block)()
        for i = 0, accumulated.blocks.Length - 1 do blocks:Add(accumulated.blocks[i]) end
        local got, tiles = false, nil
        if focus == "altered_hand" then got, tiles = pcall(function() return accumulated:ToTiles() end) end
        if got and tiles then
            for i = 0, tiles.Count - 1 do
                local valid, changed = pcall(function() return tiles[i]:GetLastTransform() ~= nil end)
                if valid and changed then previous_transformed = previous_transformed + 1 end
            end
        end
    end
    local job = { id = id, session = state.session, revision = state.revision, player = ctx.player,
        tiles = tiles, blocks = blocks, previous_transformed = previous_transformed, focus = focus, size = 5, indices = {1, 2, 3, 4, 5},
        status = "running", checked = 0, total = choose(n, 5) + choose(n, 6), valid = 0,
        top = json.array(), signatures = {}, bonus = {}, yakuTop = {}, perms = setmetatable({}, {__mode='k'}), next_check = 0 }
    active = id; remember(id, job)
    return public(job)
end
function M.status(id) return jobs[id] and public(jobs[id]) or nil end
function M.cancel(id)
    local job = jobs[id]
    if not job then return nil end
    if job.status == "running" then job.status = "canceled" end
    if active == id then active = nil end
    return public(job)
end
function M.step(now, snapshot)
    local job = active and jobs[active]
    if not job or job.status ~= "running" then active = nil; return end
    if now >= job.next_check then
        local state = snapshot(now)
        if state.session ~= job.session or state.revision ~= job.revision or not state.can_act then
            job.status = "stale"; active = nil; return
        end
        job.next_check = now + 0.2
    end
    local deadline = clock() + 0.002
    for count = 1, 64 do
        local ok, err = pcall(evaluate, job)
        if not ok then job.status = "error"; job.error = tostring(err); active = nil; return end
        job.checked = job.checked + 1
        if not advance(job.indices, #job.tiles, job.size) then
            if job.size == 5 and #job.tiles >= 6 then
                job.size, job.indices = 6, {1, 2, 3, 4, 5, 6}
            else
                local state = snapshot(clock())
                job.status = (state.session == job.session and state.revision == job.revision and state.can_act)
                    and "done" or "stale"
                active = nil; return
            end
        end
        if clock() >= deadline then break end
    end
end
return M

