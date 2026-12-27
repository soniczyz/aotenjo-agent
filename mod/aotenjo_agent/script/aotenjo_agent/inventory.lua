local json = require("aotenjo_agent.json")
local M = {}
local function number(fn)
    local ok,v=pcall(fn)
    if ok and type(v)=="number" then return v end
end
local function flag(fn)
    local ok,v=pcall(fn)
    if ok then return v==true end
end
local function displayed(item,player)
    local function localize(k) return CS.GameLocalizationManager.GetLocalizedText(k) end
    local ok,v=pcall(function()
        return item:GetDescription(player,localize)
    end)
    if not ok or not v then ok,v=pcall(function() return item:GetDescription(localize) end) end
    if ok and v then return tostring(v) end
end
local function active(o) return o and o.activeInHierarchy == true end
function M.inspect(gm, player)
    local result = { artifacts = json.array(), gadgets = json.array() }
    local refs = { artifacts = {}, gadgets = {} }
    local box = gm.MainArtifactBox
    if box and box.HeldArtifactContainers then
        for i = 0, box.HeldArtifactContainers.Count - 1 do
            local c = box.HeldArtifactContainers[i]
            local item = c and c.artifact or nil
            if item then
                result.artifacts[#result.artifacts + 1] = {
                    index = i + 1, key = tostring(item:GetNameKey()), price = item:GetSellingPrice(),
                    can_sell = player:CanSellArtifact(item) == true,
                    level = number(function() return item:GetLevel(player) end),
                    counter = number(function() return item:GetCurrentCounter() end),
                    suppressed = flag(function() return player:IsArtifactDebuffed(item) end),
                    description = displayed(item,player)
                }
                if tostring(item:GetNameKey())=="artifact_pipa_name" then
                    local ok,active=pcall(function() return item:IsAffecting(player) end)
                    if ok then result.artifacts[#result.artifacts].active=active==true end
                elseif tostring(item:GetNameKey())=="artifact_shopping_trolley_name" then
                    result.artifacts[#result.artifacts].bought_count=number(function() return player.stats:BoughtCount() end)
                elseif tostring(item:GetNameKey())=="artifact_big_encyclopedia_name" then
                    result.artifacts[#result.artifacts].non_native_yaku_count=number(function() return player:GetNonNativeYaku().Length end)
                elseif tostring(item:GetNameKey())=="artifact_dart_name" then
                    -- Dart.Serialize contains exactly its current public cycling
                    -- suit, with no future random state. Avoid private reflection.
                    local ok,value=pcall(function() return tostring(item:Serialize()) end)
                    if ok then result.artifacts[#result.artifacts].target_suit=({["0"]="Wan",["1"]="Suo",["2"]="Bing"})[value] end
                end
                refs.artifacts[i + 1] = { item = item, container = c }
            end
        end
    end
    if gm.GadgetPanelObj then
        local panel = gm.GadgetPanelObj:GetComponent(typeof(CS.UIGadgetPanel))
        if panel and panel.gadgetObjs then
            for i = 0, panel.gadgetObjs.Count - 1 do
                local slot = panel.gadgetObjs[i]:GetComponent(typeof(CS.UIGadgetSlot))
                local c = slot and slot.gadgetContainer or nil
                local item = c and c.gadget or nil
                if item then
                    result.gadgets[#result.gadgets + 1] = {
                        index = i + 1, key = tostring(item.regName), uses = item.uses,
                        price = item:GetSellingPrice(), can_use = c.canUse == true and c.canDrag == true,
                        max_targets = item:GetMaxOnUseNum(player)
                    }
                    refs.gadgets[i + 1] = { item = item, container = c }
                end
            end
        end
    end
    pcall(function()
        result.artifact_capacity = player:GetArtifactLimit()
        result.artifact_free_slots = math.max(0,result.artifact_capacity-#result.artifacts)
        result.gadget_capacity = player:GetGadgetLimit()
        result.gadget_free_slots = math.max(0, result.gadget_capacity - #result.gadgets)
    end)
    return result, refs
end
function M.targets(result, refs, entries, player)
    for _, g in ipairs(result.gadgets) do
        g.targets = json.array()
        local ref = refs.gadgets[g.index]
        if g.can_use and g.max_targets > 0 and ref then
            for id, entry in pairs(entries) do
                if (not entry.settled or ref.item:CanUseOnSettledTiles(player)) and
                    ref.item:ShouldHighlightTile(entry.tile, player) then g.targets[#g.targets + 1] = id end
            end
            table.sort(g.targets)
        end
    end
end
function M.execute(ctx, action, index, target)
    local gm, player, refs = ctx.gm, ctx.player, ctx.inventory_refs
    index = tonumber(index)
    if not index or index < 1 or index ~= math.floor(index) then return nil, "INVALID_TARGET" end
    if action == "sell_artifact" then
        local ref = refs.artifacts[index]
        if not ref or not player:CanSellArtifact(ref.item) then return nil, "INVALID_TARGET" end
        return function() ref.container:OnSellArtifact(); return true end
    elseif action == "move_artifact" then
        local ref, dest = refs.artifacts[index], tonumber(target)
        if not ref or not dest or dest ~= math.floor(dest) or not refs.artifacts[dest] or dest == index then
            return nil, "INVALID_TARGET"
        end
        return function() gm:MoveArtifactOrder(ref.item, dest - 1); return true end
    elseif action == "sell_gadget" then
        local ref = refs.gadgets[index]
        if not ref then return nil, "INVALID_TARGET" end
        return function() ref.container:OnSellGadget(); return true end
    elseif action == "use_gadget" then
        local ref = refs.gadgets[index]
        if not ref or not ref.container.canUse or not ref.container.canDrag then return nil, "INVALID_TARGET" end
        local brush_category
        if tostring(ref.item.regName)=="mini_brush" then
            local tile_id, category=tostring(target or ""):match("^(.-)|([A-Za-z]+)$")
            if not tile_id or (category~="Wan" and category~="Bing" and category~="Suo") then return nil,"INVALID_TARGET" end
            target=tile_id; brush_category=category
        end
        local entries, seen = {}, {}
        local tiles = CS.System.Collections.Generic.List(CS.Aotenjo.Tile)()
        for id in (tostring(target or "") .. ","):gmatch("(.-),") do
            local entry = (ctx.gadget_entries or ctx.entries)[id]
            if not entry or seen[id] or (entry.settled and not ref.item:CanUseOnSettledTiles(player)) or
                not ref.item:ShouldHighlightTile(entry.tile, player) then
                return nil, "INVALID_TARGET"
            end
            seen[id] = true; entries[#entries + 1] = entry; tiles:Add(entry.tile)
        end
        local max = ref.item:GetMaxOnUseNum(player)
        if #entries < 1 or #entries > max or (max > 1 and not ref.item:CanUseOnTiles(tiles, player)) then
            return nil, "INVALID_TARGET"
        end
        local function click(entry)
            if entry.settled then gm:OnSettledTileClicked(entry.container, false)
            else gm:OnTileContainerClicked(entry.container, false) end
        end
        return function()
            ref.container:TryStartUsingThisGadget()
            if not gm.gadgetUsing then return false end
            if max > 1 then
                -- EnterUseGadgetMode normally opens the frame before any tile is clicked.
                local panel = gm.GadgetSelectTilePanelObj
                local frame = active(panel) and panel:GetComponent(typeof(CS.UIGadgetTileSelectionFrame)) or nil
                if not frame then
                    click(entries[1]) -- Opens the frame without adding a tile.
                    frame = active(panel) and panel:GetComponent(typeof(CS.UIGadgetTileSelectionFrame)) or nil
                end
                if not frame then gm:ExitUseGadgetMode(); return false end
                for _, entry in ipairs(entries) do click(entry) end
                if not frame.selectedTiles or frame.selectedTiles.Count ~= #entries or
                    not frame.confirmButton:IsInteractable() then
                    gm:ExitUseGadgetMode(); return false
                end
                frame:ConfirmGadget()
            else
                click(entries[1])
                if brush_category then
                    M.brush_followup={item=ref.item,tile=entries[1].tile,category=brush_category,
                        frame=CS.UnityEngine.Time.frameCount,started=CS.UnityEngine.Time.realtimeSinceStartup}
                end
            end
            return true
        end
    end
    return nil, "BAD_REQUEST"
end
function M.step()
    local request=M.brush_followup
    if not request or CS.UnityEngine.Time.frameCount==request.frame or request.sent then return end
    if CS.UnityEngine.Time.realtimeSinceStartup-request.started>15 then M.brush_followup=nil;return end
    local panel=CS.UnityEngine.Object.FindObjectOfType(typeof(CS.MiniBrushSelectionPanel))
    if not panel or not panel:IsPendingUse(request.item,request.tile) then return end
    local canvas=panel:GetComponent(typeof(CS.UnityEngine.CanvasGroup))
    if not canvas or not canvas.interactable then return end
    local index=({Wan=0,Bing=1,Suo=2})[request.category]
    local selectable=panel.containers[index].gameObject:GetComponent(typeof(CS.AotenjoSelectable))
    if not selectable then return end
    selectable.onSubmitEvent:Invoke()
    request.sent=true
end
local binding_result
function M.binding_probe()
    if binding_result then return binding_result end
    -- This object is never added to a player or subscribed to game events.
    local item=CS.Aotenjo.DartArtifact()
    local initial=tostring(item:Serialize())
    item:Deserialize("2")
    binding_result={dart_default=initial=="1",dart_restore=tostring(item:Serialize())=="2"}
    return binding_result
end
return M

