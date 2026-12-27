local json = require("aotenjo_agent.json")
local M = {}
local observations = require("aotenjo_agent.observations")
local fields = {}
local function active(o) return o ~= nil and o.activeInHierarchy == true end
local function component(o, t) return o and o:GetComponent(typeof(t)) or nil end
local function text(o) return o and tostring(o.text or "") or "" end
local function list() return json.array() end
local function view(phase) return { phase = phase, options = list() }, {} end
local function add(v, a, option, fn)
    v.options[#v.options + 1] = option
    if fn then a[option.id] = fn end
end
local function leave(v, a, gm, method)
    add(v, a, { id = "leave", kind = "continue", label = "Leave shop" },
        function() gm[method](gm); return true end)
end
-- Some panels keep their destination private. Read only the pinned field used by the panel.
local function field(o, kind, name)
    local key = tostring(kind) .. ":" .. name
    local f = fields[key]
    if not f then
        local flags = CS.System.Enum.Parse(typeof(CS.System.Reflection.BindingFlags), "Instance, NonPublic")
        f = typeof(kind):GetField(name, flags)
        if not f then error("Missing game field " .. key) end
        fields[key] = f
    end
    return f:GetValue(o)
end
local function tile_info(t, player)
    local ok, info = pcall(function()
        return { label = t:ToString(), category = tostring(t:GetCategory()),
            order = t:GetOrder(), base_fu = t:GetBaseFu(), properties = observations.tile(t, player).properties }
    end)
    if ok then return info end
    -- Some inactive or preview containers carry an uninitialized tile.
    return { label = "Unknown tile", category = "unknown", order = 0, base_fu = 0, unavailable = true }
end
-- The native tile shop hides purchased tiles without setting group.purchased.
local function group_has_tiles(group)
    if not group or group.purchased or not active(group.gameObject) or not group.tileContainers then return false end
    for i = 0, group.tileContainers.Count - 1 do
        local tile = group.tileContainers[i]
        if tile and active(tile.gameObject) then return true end
    end
    return false
end
local function tile_options(v, a, containers, player)
    local selected, selected_count = CS.System.Collections.Generic.List(CS.Aotenjo.Tile)(), 0
    for i = 0, containers.Count - 1 do
        local c = containers[i]
        if c and active(c.gameObject) and c.tile then
            local chosen = c.selected == true
            if chosen then selected:Add(c.tile); selected_count = selected_count + 1 end
            local can = chosen and c:CanDeselect() or (not chosen and c:CanSelect())
            local info = tile_info(c.tile, player)
            can = can and not info.unavailable
            info.id, info.kind, info.selected, info.enabled = "tile:" .. tostring(i + 1), "shop_tile", chosen, can == true
            add(v, a, info, can and function() c:Toggle(); return true end or nil)
        end
    end
    return selected, selected_count
end
-- Recent game versions present the run result through a cutscene and private pages.
-- Only expose choices after the native page has enabled its input.
function M.end_presentation()
    local instance = CS.GameEndVictoryCutscenePlayer.Instance
    if not instance or not active(instance.gameObject) then return nil end
    local pages = field(instance, CS.GameEndVictoryCutscenePlayer, "m_Pages")
    local content = field(instance, CS.GameEndVictoryCutscenePlayer, "victoryContent")
    if not pages or not content or not field(pages, CS.UIGameEndVictoryPages, "inputEnabled") then
        return view("reward")
    end
    local v, a = view("run_end")
    v.result = content.IsVictory and "victory" or "defeat"
    local function available(name)
        local button = field(pages, CS.UIGameEndVictoryPages, name)
        if button and active(button.gameObject) and button:IsInteractable() then return button end
    end
    local return_button = available("m_ReturnToMenuButton")
    if return_button then
        add(v, a, { id = "return_menu", kind = "end" },
            function() return_button.onClick:Invoke(); return true end)
    end
    local endless_button = content.IsVictory and available("m_EnterEndlessButton") or nil
    if endless_button then
        add(v, a, { id = "endless", kind = "end" },
            function() endless_button.onClick:Invoke(); return true end)
    end
    return v, a
end
function M.inspect(gm, player)
    -- Higher-priority overlays must be handled by the normal menu dispatcher.
    for _, name in ipairs({"EndPanelObj", "MoneySettlePanelObj", "UpgradeYakuPackPanelObj",
        "PathSelectionPanelObj", "MiniBrushPanelObj", "FishingRodPanelObj",
        "GadgetSelectTilePanelObj",
        "PirateChestPanelObj", "WastelandPanelObj", "BossInfoPanelObj"}) do
        if active(gm[name]) then return nil end
    end
    if active(gm.GadgetShopPanelObj) then
        local v, a = view("gadget_shop")
        local panel = component(gm.GadgetShopPanelObj, CS.UIGadgetShopPanel)
        if panel and panel.toBought then
            for i = 0, panel.toBought.Count - 1 do
                local item = panel.toBought[i]
                local slot = item and item.slot and item.slot.gadgetContainer or nil
                local gadget = slot and slot.gadget or nil
                if gadget and active(item.gameObject) and item.buyButton and item.buyButton:IsInteractable() then
                    add(v, a, { id = "gadget:" .. tostring(i + 1), kind = "gadget",
                        key = tostring(gadget.regName), label = slot:GetHeader(), description = slot:GetContent(),
                        rarity = (tostring(gadget:GetRarity()):match("^%s*([^:]+)") or ""), price = item.price,
                        affordable = item.price <= player:GetMoney(), enabled = true,
                        can_obtain = gadget:CanObtainBy(player, false) == true },
                        function() item:OnBuyGadget(); return true end)
                end
            end
        end
        leave(v, a, gm, "OnExitGadgetShopPanel")
        return v, a
    end
    if active(gm.TileAddPanelObj) then
        local v, a = view("tile_add")
        local panel = component(gm.TileAddPanelObj, CS.UIAddTileShopPanel)
        local ok, data = pcall(field, panel, CS.UIAddTileShopPanel, "data")
        if ok and data then v.event = observations.destination(data) end
        if panel and panel.groups then
            for i = 0, panel.groups.Count - 1 do
                local group = panel.groups[i]
                if group_has_tiles(group) then
                    local names, visible_tiles = list(), list()
                    for j = 0, group.tileContainers.Count - 1 do
                        local t = group.tileContainers[j].tile
                        if t then
                            local info = tile_info(t, player); names[#names + 1] = info.label
                            visible_tiles[#visible_tiles + 1] = info
                        end
                    end
                    add(v, a, { id = "add:" .. tostring(i + 1), kind = "tile_add",
                        label = table.concat(names, " "), tiles = visible_tiles, price = group.price,
                        affordable = group.price <= player:GetMoney() },
                        function() return group:OnClick() end)
                end
            end
        end
        leave(v, a, gm, "OnExitAddTilePanel")
        return v, a
    end
    if active(gm.AddFlowerPanelObj) then
        local v, a = view("add_flower")
        local panel = component(gm.AddFlowerPanelObj, CS.UIAddFlowerTileShopPanel)
        if panel and panel.groups then
            for i = 0, panel.groups.Count - 1 do
                local group = panel.groups[i]
                if group and active(group.gameObject) and not group.purchased and group.tileContainers then
                    local tiles, labels = list(), {}
                    for j = 0, group.tileContainers.Count - 1 do
                        local tile = group.tileContainers[j].tile
                        if tile then
                            local info = tile_info(tile, player)
                            tiles[#tiles + 1] = info
                            labels[#labels + 1] = info.label
                        end
                    end
                    if #tiles > 0 then
                        add(v, a, { id = "add:" .. tostring(i + 1), kind = "flower",
                            label = table.concat(labels, " "), tiles = tiles },
                            function() return group:OnClick() end)
                    end
                end
            end
        end
        leave(v, a, gm, "OnExitAddFlowerPanel")
        return v, a
    end
    if active(gm.TileDeletePanelObj) then
        local v, a = view("tile_delete")
        local panel = component(gm.TileDeletePanelObj, CS.UIDeleteTileShopPanel)
        if panel and panel.containers then
            local selected, count = tile_options(v, a, panel.containers, player)
            local data = field(panel, CS.UIDeleteTileShopPanel, "data")
            if data then
                local ok, event = pcall(observations.destination, data)
                if ok then v.event = event end
                v.required_count = data:GetDeleteAmount()
                local price = count > 0 and data:GetPrice(selected) or nil
                local ready = count == v.required_count and price and price <= player:GetMoney()
                add(v, a, { id = "delete", kind = "delete", label = "Delete selected tiles",
                    price = price or 0, affordable = price ~= nil and price <= player:GetMoney(), enabled = ready == true },
                    ready and function() panel:OnDelete(); return true end or nil)
            end
        end
        leave(v, a, gm, "OnExitTileDeleteShopPanel")
        return v, a
    end
    if active(gm.TileModifyPanelObj) then
        local v, a = view("tile_modify")
        local panel = component(gm.TileModifyPanelObj, CS.ModifyTileShopPanel)
        if panel and panel.containers and panel.packContainers then
            local _, count = tile_options(v, a, panel.containers, player)
            local ok, data = pcall(field, panel, CS.ModifyTileShopPanel, "data")
            if ok and data then v.event = observations.destination(data) end
            for i = 0, panel.packContainers.Count - 1 do
                local item = panel.packContainers[i]
                local pack = item and item.pack or nil
                if pack and active(item.gameObject) then
                    local ready = count == pack.count and pack.price <= player:GetMoney()
                    add(v, a, { id = "pack:" .. tostring(i + 1), kind = "modify_pack",
                        label = text(item.countText), required_count = pack.count, price = pack.price,
                        blueprint = observations.properties(pack.bluePrint, player),
                        affordable = pack.price <= player:GetMoney(), enabled = ready == true },
                        ready and function() item:OnClick(); return true end or nil)
                end
            end
        end
        leave(v, a, gm, "OnExitModifyTileShopPanel")
        return v, a
    end
    if active(gm.ArtifactShopPanelObj) then
        local shop = component(gm.ArtifactShopPanelObj, CS.UIArtifactShopPanelContainer)
        if not shop then return nil end
        local result = shop.yakuPackResultPanel
        if result and active(result.gameObject) then
            local v, a = view("pack_result")
            add(v, a, { id = "continue", kind = "continue", label = "Apply yaku pack" },
                function() result:OnReturn(); return true end)
            return v, a
        end
        if shop.IsOpeningPack then return view("reward") end
        -- Append these choices to the artifact shop view in menus.lua.
        return nil
    end
    if active(gm.ScarletChooseMainCategoryPanelObj) then
        local v, a = view("scarlet_choice")
        local panel = component(gm.ScarletChooseMainCategoryPanelObj, CS.UIScarletDeckChooseMainSuitPanel)
        if panel then
            for _, item in ipairs({{"left", panel.left}, {"right", panel.right}}) do
                local c = item[2]
                if c and active(c.gameObject) and c:IsInteractable() then
                    add(v, a, { id = item[1], kind = "scarlet", label = tostring(c.mainCategory),
                        secondary = tostring(c.subCategory), description = text(c.bonusDescription) },
                        function() c:OnClick(); return true end)
                end
            end
        end
        return v, a
    end
    return nil
end
function M.books(v, a, shop, player)
    if not shop.yakuPackDisplays then return end
    for i = 0, shop.yakuPackDisplays.Length - 1 do
        local item = shop.yakuPackDisplays[i]
        if item and active(item.gameObject) and item.yakuPack and item.trigger and item.trigger:IsInteractable() then
            local price = tonumber((text(item.yakuPackPrice):gsub("<[^>]+>", "")):match("%d+"))
            if price then
                add(v, a, { id = "book:" .. tostring(i + 1), kind = "book",
                    key = tostring(item.yakuPack:GetRegName()), label = text(item.yakuPackName),
                    price = price, affordable = price <= player:GetMoney() },
                    function() item:OnBuyYakuPack(); return true end)
            end
        end
    end
end
function M.main(main)
    if not main or not active(main.gameObject) or main.IsBusy or CS.MainMenu.IsRestartRelayActive then return nil end
    if active(main.deckSelectionPanel) then
        local panel = main.deckSelectionPanel:GetComponentInChildren(typeof(CS.UIMahjongChoicePanel), true)
        if not panel then return view("deck_selection") end
        local decks = field(panel, CS.UIMahjongChoicePanel, "decks")
        local profile = CS.ProfileManager.GetCurrentPlayerProfile()
        local stats = profile and profile.profileStats or nil
        local v, a = view("deck_selection")
        if not decks or not stats then return v, a end
        for i = 0, decks.Count - 1 do
            local deck = decks[i]
            if deck and deck:IsUnlocked(stats) then
                local sets = deck:GetAvailableMaterialSets()
                for j = 0, sets.Length - 1 do
                    local material = sets[j]
                    if material and material:IsUnlocked(stats) then
                        add(v, a, { id = "new:" .. tostring(i + 1) .. ":" .. tostring(j + 1),
                            kind = "new_run", label = tostring(deck:GetRegName()) .. " / " .. tostring(material:GetRegName()),
                            ascension = 0 }, function()
                            panel:SetIndex(i)
                            local current = field(panel, CS.UIMahjongChoicePanel, "materialIndex")
                            for step = 1, sets.Length do
                                if current == j then break end
                                panel:SelectNextMaterialSet()
                                current = field(panel, CS.UIMahjongChoicePanel, "materialIndex")
                            end
                            if current ~= j then return false end
                            panel:OnSelectAscensionLevel(0)
                            panel:SetSeed("")
                            panel:InitNewGame()
                            return true
                        end)
                    end
                end
            end
        end
        return v, a, main
    end
    if not active(main.continueButton) and active(main.startNewGameButton) then
        local v, a = view("main_menu")
        add(v, a, { id = "new_game", kind = "start", label = "Open new game selection" },
            function() main:OnCreateNewGame(); return true end)
        return v, a, main
    end
    return nil
end
return M

